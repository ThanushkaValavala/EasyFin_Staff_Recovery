const express = require('express');
const router = express.Router();

const adminAuthController = require('../controllers/adminAuthController');
const { adminProtect } = require('../middleware/authMiddleware');

router.post('/auth/login', adminAuthController.login);
router.get('/me', adminProtect, adminAuthController.getMe);

module.exports = router;
