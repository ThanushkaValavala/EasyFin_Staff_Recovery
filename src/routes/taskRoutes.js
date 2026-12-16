const express = require('express');
const jwt = require('jsonwebtoken');
const router = express.Router();
const taskController = require('../controllers/taskController');
const { protect } = require('../middleware/authMiddleware');

const rejectAdminToken = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (decoded && decoded.role === 'admin') {
        return res.status(403).json({
          success: false,
          message: 'Access denied. Staff authentication required.',
        });
      }
    } catch (_) {
      // Let protect handle invalid/expired tokens
    }
  }
  return next();
};

router.get('/', protect, taskController.getAssignedTasks);
router.get('/assigned', protect, taskController.getAssignedTasks);
router.get('/completed', protect, taskController.getCompletedTasks);
router.get('/locations', protect, taskController.getLocations);
router.get('/active', protect, taskController.getActiveTask);
router.get('/completed/:taskId', protect, taskController.getCompletedTaskDetail);

router.get('/follow-ups', rejectAdminToken, protect, taskController.getStaffFollowUps);
router.get('/admin/:assignmentId', rejectAdminToken, protect, taskController.getAdminTaskDetail);
router.post('/admin/:assignmentId/start', protect, taskController.startAdminTaskRecovery);
router.post('/:customerId/start', protect, taskController.startTaskRecovery);
router.post('/:customerId/complete', protect, taskController.completeTask);
router.post('/:customerId/cancel', protect, taskController.cancelTaskRecovery);

module.exports = router;
