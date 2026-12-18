const express = require('express');
const reportController = require('../controllers/reportController');

const router = express.Router();

router.get('/filters', reportController.getReportFilters);
router.get('/mercaderistas', reportController.getMercaderistasReport);

module.exports = router;
