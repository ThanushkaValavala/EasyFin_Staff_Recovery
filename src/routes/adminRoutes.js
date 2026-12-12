const express = require('express');
const router = express.Router();

const adminAuthController = require('../controllers/adminAuthController');
const adminRecoveryTasksController = require('../controllers/adminRecoveryTasksController');
const { adminProtect } = require('../middleware/authMiddleware');

router.post('/auth/login', adminAuthController.login);
router.get('/me', adminProtect, adminAuthController.getMe);
router.get('/recovery-tasks', adminProtect, adminRecoveryTasksController.listRecoveryTasks);
router.get('/recovery-tasks/:id', adminProtect, adminRecoveryTasksController.getRecoveryTaskById);

module.exports = router;
