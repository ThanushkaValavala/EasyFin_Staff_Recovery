const mongoose = require('mongoose');

/**
 * GET /api/v1/admin/recovery-tasks
 * Returns all AdminCustomerLoan records for the authenticated admin's branch,
 * sorted by memberId ascending, projecting only _id, name, memberId.
 */
exports.listRecoveryTasks = async (req, res) => {
  try {
    const AdminCustomerLoan = req.models && req.models.AdminCustomerLoan;
    if (!AdminCustomerLoan) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
      });
    }

    const tasks = await AdminCustomerLoan.find({})
      .select('_id name memberId')
      .sort({ memberId: 1 })
      .lean();

    return res.status(200).json({
      success: true,
      count: tasks.length,
      tasks,
    });
  } catch (err) {
    console.error('[adminRecoveryTasks] listRecoveryTasks error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to load recovery tasks.',
    });
  }
};

/**
 * GET /api/v1/admin/recovery-tasks/:id
 * Validates ObjectId, looks up record in the token branch's AdminCustomerLoan collection only,
 * and returns the full record plus branch from the verified token.
 */
exports.getRecoveryTaskById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id || !/^[0-9a-fA-F]{24}$/.test(id) || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid recovery task ID.',
      });
    }

    const AdminCustomerLoan = req.models && req.models.AdminCustomerLoan;
    if (!AdminCustomerLoan) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
      });
    }

    const record = await AdminCustomerLoan.findById(id).lean();
    if (!record) {
      return res.status(404).json({
        success: false,
        message: 'Recovery task not found.',
      });
    }

    const task = {
      ...record,
      branch: req.branch,
    };

    return res.status(200).json({
      success: true,
      branch: req.branch,
      task,
    });
  } catch (err) {
    console.error('[adminRecoveryTasks] getRecoveryTaskById error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to load recovery task details.',
    });
  }
};
