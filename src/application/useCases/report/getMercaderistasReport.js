const mongoose = require('mongoose');
const OrderModel = require('../../../infrastructure/persistence/models/OrderModel');
const ProductModel = require('../../../infrastructure/persistence/models/ProductModel');
const ShopModel = require('../../../infrastructure/persistence/models/ShopModel');
const CityModel = require('../../../infrastructure/persistence/models/CityModel');
const PlatformModel = require('../../../infrastructure/persistence/models/PlatformModel');
const UserModel = require('../../../infrastructure/persistence/models/UserModel');
const CategoryModel = require('../../../infrastructure/persistence/models/CategoryModel');
const RealSaleModel = require('../../../infrastructure/persistence/models/RealSaleModel');

const groupFields = {
    total: { id: { $literal: 'total' }, name: { $literal: 'Total general' } },
    product: { id: '$product._id', name: '$product.displayName' },
    shop: { id: '$shop._id', name: '$shop.name' },
    merchandiser: {
        id: '$user._id',
        name: {
            $concat: [
                { $ifNull: ['$user.name', ''] },
                ' ',
                { $ifNull: ['$user.surname', ''] },
            ],
        },
    },
    city: { id: '$city._id', name: '$city.name' },
    platform: { id: '$platform._id', name: '$platform.name' },
    category: { id: '$category._id', name: '$category.name' },
};

const numeric = (field) => ({
    $convert: { input: field, to: 'double', onError: 0, onNull: 0 },
});

const toId = (value) => value ? new mongoose.Types.ObjectId(value) : undefined;

const realSaleScope = async ({ startDate, endDate, filters, productId }) => {
    const records = await RealSaleModel.find({
        startDate,
        endDate,
        ...(filters.platform ? { platformId: filters.platform } : {}),
        ...(filters.city ? { cityId: filters.city } : {}),
        ...(filters.shop ? { shopId: filters.shop } : {}),
    })
        .select('shopId cityId platformId categories')
        .lean();

    const unitsByKey = new Map();
    const put = (key, units) => unitsByKey.set(key, (unitsByKey.get(key) || 0) + Number(units || 0));
    const id = (value) => value?.toString();

    records.forEach((record) => {
        (record.categories || []).forEach((category) => {
            if (!productId) put(`category:${id(category.categoryId)}`, category.realSale);
            (category.products || []).forEach((product) => {
                if (productId && id(product.productId) !== productId) return;
                const units = Number(product.realSale || 0);
                put(`detail:${id(record.shopId)}:${id(product.productId)}`, units);
                put(`product:${id(product.productId)}`, units);
                put('total', units);
                put(`shop:${id(record.shopId)}`, units);
                put(`city:${id(record.cityId)}`, units);
                put(`platform:${id(record.platformId)}`, units);
            });
        });
    });

    return { available: records.length > 0, unitsByKey };
};

class GetMercaderistasReport {
    async execute({
        startDate,
        endDate,
        platformId,
        cityId,
        shopId,
        productId,
        merchandiserId,
        groupBy = 'product',
        presentation = 'accumulated',
        sheetLayout = 'consolidated',
    }) {
        const validDate = (value) => {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
            const parsedDate = new Date(`${value}T00:00:00.000Z`);
            return !Number.isNaN(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === value;
        };
        if (!validDate(startDate) || !validDate(endDate) || startDate > endDate) {
            throw new RangeError('Envía un rango válido con fechas YYYY-MM-DD.');
        }
        if (!groupFields[groupBy]) {
            throw new RangeError('El nivel de detalle solicitado no es válido.');
        }
        if (!['accumulated', 'detailed', 'period'].includes(presentation)) {
            throw new RangeError('La presentación solicitada no es válida.');
        }
        if (!['consolidated', 'shop', 'category'].includes(sheetLayout)) {
            throw new RangeError('La organización del archivo solicitada no es válida.');
        }

        const idFilters = { platformId, cityId, shopId, productId, merchandiserId };
        Object.entries(idFilters).forEach(([name, value]) => {
            if (value && !mongoose.isValidObjectId(value)) {
                throw new RangeError(`El filtro ${name} no contiene un identificador válido.`);
            }
        });

        const start = new Date(`${startDate}T00:00:00.000Z`);
        const end = new Date(`${endDate}T23:59:59.999Z`);
        const filters = {
            ...(platformId ? { platform: toId(platformId) } : {}),
            ...(cityId ? { cityId: toId(cityId) } : {}),
            ...(shopId ? { shop: toId(shopId) } : {}),
            ...(merchandiserId ? { user: toId(merchandiserId) } : {}),
        };
        const selectedGroup = groupFields[groupBy];
        const isDetailed = presentation === 'detailed';

        const pipeline = [
            { $match: { date: { $gte: start, $lte: end }, ...filters } },
            { $unwind: '$orderDetails' },
            ...(productId ? [{ $match: { 'orderDetails.product': toId(productId) } }] : []),
            { $lookup: { from: ProductModel.collection.name, localField: 'orderDetails.product', foreignField: '_id', as: 'product' } },
            { $unwind: { path: '$product', preserveNullAndEmptyArrays: true } },
            { $lookup: { from: ShopModel.collection.name, localField: 'shop', foreignField: '_id', as: 'shop' } },
            { $unwind: { path: '$shop', preserveNullAndEmptyArrays: true } },
            { $lookup: { from: CityModel.collection.name, localField: 'cityId', foreignField: '_id', as: 'city' } },
            { $unwind: { path: '$city', preserveNullAndEmptyArrays: true } },
            { $lookup: { from: PlatformModel.collection.name, localField: 'platform', foreignField: '_id', as: 'platform' } },
            { $unwind: { path: '$platform', preserveNullAndEmptyArrays: true } },
            { $lookup: { from: UserModel.collection.name, localField: 'user', foreignField: '_id', as: 'user' } },
            { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
            { $lookup: { from: CategoryModel.collection.name, localField: 'product.categoryId', foreignField: '_id', as: 'category' } },
            { $unwind: { path: '$category', preserveNullAndEmptyArrays: true } },
            {
                $addFields: {
                    salesUnits: numeric('$orderDetails.VENT'),
                    damageUnits: numeric('$orderDetails.AVER'),
                    lotUnits: numeric('$orderDetails.LOTE'),
                    orderedUnits: numeric('$orderDetails.PEDI'),
                    realOrderedUnits: numeric('$orderDetails.PEDI_REAL'),
                    receivedUnits: numeric('$orderDetails.RECI'),
                    salePrice: numeric('$orderDetails.salePrice'),
                    salesProfit: numeric('$orderDetails.RENT'),
                },
            },
        ];

        if (isDetailed) {
            pipeline.push({
                $project: {
                    _id: 0,
                    id: { $toString: '$_id' },
                    date: { $dateToString: { format: '%Y-%m-%d', date: '$date' } },
                    productId: { $toString: '$product._id' },
                    productName: '$product.displayName',
                    sku: '$product.internalProductNumber',
                    categoryId: { $toString: '$category._id' },
                    categoryName: '$category.name',
                    shopId: { $toString: '$shop._id' },
                    shopName: '$shop.name',
                    cityId: { $toString: '$city._id' },
                    cityName: '$city.name',
                    platformId: { $toString: '$platform._id' },
                    platformName: '$platform.name',
                    merchandiserId: { $toString: '$user._id' },
                    merchandiserName: { $concat: [{ $ifNull: ['$user.name', ''] }, ' ', { $ifNull: ['$user.surname', ''] }] },
                    observations: '$details',
                    salesUnits: 1,
                    salesValue: { $multiply: ['$salesUnits', '$salePrice'] },
                    damageUnits: 1,
                    damageValue: { $multiply: ['$damageUnits', '$salePrice'] },
                    lotUnits: 1,
                    orderedUnits: 1,
                    orderedValue: { $multiply: ['$orderedUnits', '$salePrice'] },
                    realOrderedUnits: 1,
                    realOrderedValue: { $multiply: ['$realOrderedUnits', '$salePrice'] },
                    receivedUnits: 1,
                    receivedValue: { $multiply: ['$receivedUnits', '$salePrice'] },
                    salesProfit: 1,
                    damagePercent: {
                        $cond: [
                            { $gt: [{ $multiply: ['$salesUnits', '$salePrice'] }, 0] },
                            { $multiply: [{ $divide: [{ $multiply: ['$damageUnits', '$salePrice'] }, { $multiply: ['$salesUnits', '$salePrice'] }] }, 100] },
                            0,
                        ],
                    },
                    receivedPercent: {
                        $cond: [
                            { $gt: ['$orderedUnits', 0] },
                            { $multiply: [{ $divide: ['$receivedUnits', '$orderedUnits'] }, 100] },
                            0,
                        ],
                    },
                },
            });
        } else {
            const groupParts = { dimension: selectedGroup.id };
            if (sheetLayout === 'shop') groupParts.sheet = '$shop._id';
            if (sheetLayout === 'category') groupParts.sheet = '$category._id';
            if (presentation === 'period') {
                groupParts.date = { $dateToString: { format: '%Y-%m-%d', date: '$date' } };
            }
            const groupKey = Object.keys(groupParts).length === 1 ? selectedGroup.id : groupParts;
            pipeline.push(
                {
                    $group: {
                        _id: groupKey,
                        dimensionId: { $first: { $toString: selectedGroup.id } },
                        dimensionName: { $first: selectedGroup.name },
                        sheetGroupId: sheetLayout === 'shop'
                            ? { $first: { $toString: '$shop._id' } }
                            : (sheetLayout === 'category' ? { $first: { $toString: '$category._id' } } : { $first: { $literal: null } }),
                        sheetGroupName: sheetLayout === 'shop'
                            ? { $first: '$shop.name' }
                            : (sheetLayout === 'category' ? { $first: '$category.name' } : { $first: { $literal: null } }),
                        period: presentation === 'period'
                            ? { $first: { $dateToString: { format: '%Y-%m-%d', date: '$date' } } }
                            : { $first: { $literal: null } },
                        productId: { $first: { $toString: '$product._id' } },
                        productName: { $first: '$product.displayName' },
                        sku: { $first: '$product.internalProductNumber' },
                        categoryId: { $first: { $toString: '$category._id' } },
                        categoryName: { $first: '$category.name' },
                        shopId: { $first: { $toString: '$shop._id' } },
                        shopName: { $first: '$shop.name' },
                        cityId: { $first: { $toString: '$city._id' } },
                        cityName: { $first: '$city.name' },
                        platformId: { $first: { $toString: '$platform._id' } },
                        platformName: { $first: '$platform.name' },
                        merchandiserId: { $first: { $toString: '$user._id' } },
                        merchandiserName: {
                            $first: { $concat: [{ $ifNull: ['$user.name', ''] }, ' ', { $ifNull: ['$user.surname', ''] }] },
                        },
                        observations: { $addToSet: '$details' },
                        salesUnits: { $sum: '$salesUnits' },
                        salesValue: { $sum: { $multiply: ['$salesUnits', '$salePrice'] } },
                        damageUnits: { $sum: '$damageUnits' },
                        damageValue: { $sum: { $multiply: ['$damageUnits', '$salePrice'] } },
                        lotUnits: { $sum: '$lotUnits' },
                        orderedUnits: { $sum: '$orderedUnits' },
                        orderedValue: { $sum: { $multiply: ['$orderedUnits', '$salePrice'] } },
                        realOrderedUnits: { $sum: '$realOrderedUnits' },
                        realOrderedValue: { $sum: { $multiply: ['$realOrderedUnits', '$salePrice'] } },
                        receivedUnits: { $sum: '$receivedUnits' },
                        receivedValue: { $sum: { $multiply: ['$receivedUnits', '$salePrice'] } },
                        salesProfit: { $sum: '$salesProfit' },
                    },
                },
                {
                    $addFields: {
                        damagePercent: {
                            $cond: [
                                { $gt: ['$salesValue', 0] },
                                { $multiply: [{ $divide: ['$damageValue', '$salesValue'] }, 100] },
                                0,
                            ],
                        },
                        receivedPercent: {
                            $cond: [
                                { $gt: ['$orderedUnits', 0] },
                                { $multiply: [{ $divide: ['$receivedUnits', '$orderedUnits'] }, 100] },
                                0,
                            ],
                        },
                    },
                },
                { $sort: { dimensionName: 1, period: 1 } },
            );
        }

        const [rows, realSales] = await Promise.all([
            OrderModel.aggregate(pipeline).allowDiskUse(true),
            realSaleScope({
                startDate: start,
                endDate: new Date(`${endDate}T00:00:00.000Z`),
                filters: {
                    platform: platformId,
                    city: cityId,
                    shop: shopId,
                },
                productId,
            }),
        ]);

        rows.forEach((row) => {
            if (!realSales.available || presentation === 'period' || groupBy === 'merchandiser' || merchandiserId || (productId && groupBy === 'category')) {
                row.realSalesUnits = null;
                return;
            }
            const key = isDetailed || (sheetLayout === 'shop' && groupBy !== 'shop')
                ? `detail:${row.shopId}:${row.productId}`
                : (groupBy === 'total' ? 'total' : `${groupBy}:${row.dimensionId}`);
            row.realSalesUnits = realSales.unitsByKey.get(key) || 0;
        });

        return {
            generatedAt: new Date().toISOString(),
            filters: { startDate, endDate, platformId, cityId, shopId, productId, merchandiserId, groupBy, presentation, sheetLayout },
            realSalesAvailable: realSales.available,
            rows,
        };
    }
}

module.exports = new GetMercaderistasReport();
