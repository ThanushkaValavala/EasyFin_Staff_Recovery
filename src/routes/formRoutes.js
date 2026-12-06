const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const formPdfController = require('../controllers/formPdfController');

router.get('/sessions/:sessionId/link', protect, formPdfController.createDownloadLink);
router.get('/download', formPdfController.downloadFormPdf);

module.exports = router;
