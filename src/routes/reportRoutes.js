const express = require('express');
const router = express.Router();
const reportController = require('../controllers/reportController');
const adminReportsController = require('../controllers/adminReportsController');
const { protect } = require('../middleware/authMiddleware');

router.get('/download', adminReportsController.downloadReportPdf);
router.post('/submit', protect, reportController.submitReport);
router.get('/history', protect, reportController.getReportsHistory);
router.get('/:id', protect, reportController.getReportDetail);

module.exports = router;
