const express = require('express');
const router = express.Router();

const adminAuthController = require('../controllers/adminAuthController');
const adminRecoveryTasksController = require('../controllers/adminRecoveryTasksController');
const adminAssignTasksController = require('../controllers/adminAssignTasksController');
const adminReportsController = require('../controllers/adminReportsController');
const adminFollowUpsController = require('../controllers/adminFollowUpsController');
const adminRecoveryExportsController = require('../controllers/adminRecoveryExportsController');
const { adminProtect } = require('../middleware/authMiddleware');

router.post('/auth/login', adminAuthController.login);
router.get('/me', adminProtect, adminAuthController.getMe);
router.get('/follow-ups', adminProtect, adminFollowUpsController.getAdminFollowUps);
router.get('/reports', adminProtect, adminReportsController.getAdminReports);
router.get('/reports/pdf-link', adminProtect, adminReportsController.createReportPdfLink);
router.get('/recovery-tasks', adminProtect, adminRecoveryTasksController.listRecoveryTasks);
router.get('/recovery-tasks/:id/status', adminProtect, adminRecoveryTasksController.getRecoveryTaskStatus);
router.get('/recovery-tasks/:id/form-link', adminProtect, adminRecoveryTasksController.createRecoveryTaskFormLink);
router.get('/recovery-tasks/:id/form-pdf', adminProtect, adminRecoveryTasksController.downloadRecoveryTaskFormPdf);
router.get('/recovery-tasks/:id/combined-feedback.pdf', adminProtect, adminRecoveryExportsController.downloadCombinedFeedbackPdf);
router.get('/recovery-tasks/:id', adminProtect, adminRecoveryTasksController.getRecoveryTaskById);
router.get('/recovery-register/export.xlsx', adminProtect, adminRecoveryExportsController.exportRecoveryRegisterExcel);

router.get('/assign-tasks/customers', adminProtect, adminAssignTasksController.listAssignCustomers);
router.get('/assign-tasks/history', adminProtect, adminAssignTasksController.listAllAssignHistory);
router.get('/assign-tasks/:loanId/summary', adminProtect, adminAssignTasksController.getAssignSummary);
router.get('/assign-tasks/:loanId/available-agents', adminProtect, adminAssignTasksController.getAvailableAgents);
router.post('/assign-tasks/:loanId/assign', adminProtect, adminAssignTasksController.assignTask);
router.get('/assign-tasks/:loanId/history', adminProtect, adminAssignTasksController.getAssignHistory);

module.exports = router;
