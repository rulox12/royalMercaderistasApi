const GetMercaderistasReport = require('../../../application/useCases/report/getMercaderistasReport');
const PlatformModel = require('../../../infrastructure/persistence/models/PlatformModel');
const CityModel = require('../../../infrastructure/persistence/models/CityModel');
const ShopModel = require('../../../infrastructure/persistence/models/ShopModel');
const ProductModel = require('../../../infrastructure/persistence/models/ProductModel');
const UserModel = require('../../../infrastructure/persistence/models/UserModel');

const reportController = {
    getReportFilters: async (req, res) => {
        try {
            const [platforms, cities, shops, products, merchandisers] = await Promise.all([
                PlatformModel.find().select('_id name').sort({ name: 1 }).lean(),
                CityModel.find().select('_id name').sort({ name: 1 }).lean(),
                ShopModel.find().select('_id name shopNumber platformId cityId').sort({ name: 1 }).lean(),
                ProductModel.find().select('_id name displayName internalProductNumber categoryId').sort({ name: 1 }).lean(),
                UserModel.find().select('_id name surname').sort({ name: 1, surname: 1 }).lean(),
            ]);

            return res.status(200).json({ platforms, cities, shops, products, merchandisers });
        } catch (error) {
            console.error('Error cargando filtros de reportes:', error);
            return res.status(500).json({ error: 'No fue posible cargar los filtros del reporte.' });
        }
    },

    getMercaderistasReport: async (req, res) => {
        try {
            const report = await GetMercaderistasReport.execute(req.query);
            return res.status(200).json(report);
        } catch (error) {
            if (error instanceof RangeError) {
                return res.status(400).json({ error: error.message });
            }
            console.error('Error generando reporte de mercaderistas:', error);
            return res.status(500).json({ error: 'No fue posible generar el reporte.' });
        }
    },
};

module.exports = reportController;
