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

function mapAssignmentRecoveryStatus(status) {
  if (status === 'Completed') return 'Completed';
  if (status === 'In Progress') return 'In Progress';
  return 'Not Started';
}

function extractSessionRemarks(session) {
  if (!session) return null;
  const candidates = [
    session.visitRemarks,
    session.notMetReason,
  ];
  for (const val of candidates) {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed) return trimmed;
    }
  }
  return null;
}

/**
 * GET /api/v1/admin/recovery-tasks/:id/status
 * Returns assignment status, assigned agent (name, employeeId), recovery status,
 * and remarks from the latest COMPLETED RecoverySession linked by adminAssignmentId.
 */
exports.getRecoveryTaskStatus = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id || !/^[0-9a-fA-F]{24}$/.test(id) || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid recovery task ID.',
      });
    }

    const { AdminCustomerLoan, AdminTaskAssignment, RecoverySession, Staff } = req.models || {};
    if (!AdminCustomerLoan || !AdminTaskAssignment) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
      });
    }

    const loan = await AdminCustomerLoan.findById(id).select('_id').lean();
    if (!loan) {
      return res.status(404).json({
        success: false,
        message: 'Recovery task not found.',
      });
    }

    const latestAssignment = await AdminTaskAssignment.findOne({ loanRef: loan._id })
      .sort({ createdAt: -1, _id: -1 })
      .lean();

    if (!latestAssignment) {
      return res.status(200).json({
        success: true,
        assignmentStatus: 'Not Assigned',
        agent: null,
        recoveryStatus: 'Not Started',
        remarks: null,
      });
    }

    let agentName = latestAssignment.staffName || '';
    let agentEmployeeId = latestAssignment.employeeId || '';
    if ((!agentName || !agentEmployeeId) && Staff && latestAssignment.staffId) {
      const staffDoc = await Staff.findById(latestAssignment.staffId)
        .select('name employeeId')
        .lean();
      if (staffDoc) {
        if (!agentName) agentName = staffDoc.name || '';
        if (!agentEmployeeId) agentEmployeeId = staffDoc.employeeId || '';
      }
    }

    const recoveryStatus = mapAssignmentRecoveryStatus(latestAssignment.status);

    let remarks = null;
    if (RecoverySession) {
      const latestCompletedSession = await RecoverySession.findOne({
        adminAssignmentId: latestAssignment._id,
        status: 'COMPLETED',
      })
        .sort({ endTime: -1, updatedAt: -1, createdAt: -1 })
        .select('visitRemarks notMetReason')
        .lean();
      remarks = extractSessionRemarks(latestCompletedSession);
    }

    return res.status(200).json({
      success: true,
      assignmentStatus: 'Assigned',
      agent: {
        name: agentName,
        employeeId: agentEmployeeId,
      },
      recoveryStatus,
      remarks,
    });
  } catch (err) {
    console.error('[adminRecoveryTasks] getRecoveryTaskStatus error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to load recovery status.',
    });
  }
};
