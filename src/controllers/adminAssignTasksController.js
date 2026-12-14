const mongoose = require('mongoose');

function isValidObjectId(id) {
  return Boolean(
    id &&
    /^[0-9a-fA-F]{24}$/.test(String(id)) &&
    mongoose.Types.ObjectId.isValid(String(id))
  );
}

/**
 * GET /api/v1/admin/assign-tasks/:loanId/summary
 */
exports.getAssignSummary = async (req, res) => {
  try {
    const { loanId } = req.params;
    if (!isValidObjectId(loanId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid customer loan ID.',
      });
    }

    const { AdminCustomerLoan, AdminTaskAssignment } = req.models || {};
    if (!AdminCustomerLoan || !AdminTaskAssignment) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
      });
    }

    const loan = await AdminCustomerLoan.findById(loanId)
      .select('_id name memberId mobileNo location')
      .lean();

    if (!loan) {
      return res.status(404).json({
        success: false,
        message: 'Customer loan not found.',
      });
    }

    const assignments = await AdminTaskAssignment.find({ loanRef: loan._id })
      .select('metSessionIds')
      .lean();

    const timesAssigned = assignments.length;
    const customersMet = assignments.reduce(
      (sum, item) => sum + (Array.isArray(item.metSessionIds) ? item.metSessionIds.length : 0),
      0
    );

    return res.status(200).json({
      success: true,
      customer: {
        _id: loan._id,
        name: loan.name || '',
        memberId: loan.memberId || '',
        mobileNo: loan.mobileNo || '',
        location: loan.location || '',
      },
      branch: req.branch,
      timesAssigned,
      customersMet,
    });
  } catch (err) {
    console.error('[adminAssignTasks] getAssignSummary error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to load assignment summary.',
    });
  }
};

/**
 * GET /api/v1/admin/assign-tasks/:loanId/available-agents
 */
exports.getAvailableAgents = async (req, res) => {
  try {
    const { loanId } = req.params;
    if (!isValidObjectId(loanId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid customer loan ID.',
      });
    }

    const { AdminCustomerLoan, AdminTaskAssignment, Staff } = req.models || {};
    if (!AdminCustomerLoan || !AdminTaskAssignment || !Staff) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
      });
    }

    const loan = await AdminCustomerLoan.findById(loanId).select('_id').lean();
    if (!loan) {
      return res.status(404).json({
        success: false,
        message: 'Customer loan not found.',
      });
    }

    const [existingAssignments, activeAgents] = await Promise.all([
      AdminTaskAssignment.find({ loanRef: loan._id }).select('staffId').lean(),
      Staff.find({ isActive: true, role: 'field_officer' })
        .select('_id name employeeId')
        .sort({ name: 1 })
        .lean(),
    ]);

    const totalActiveAgents = activeAgents.length;
    const customerAssignedSet = new Set(existingAssignments.map((a) => String(a.staffId)));

    const response = {
      success: true,
      agents: activeAgents.map((a) => ({
        _id: a._id,
        name: a.name || '',
        employeeId: a.employeeId || '',
        alreadyAssignedToThisLoan: customerAssignedSet.has(String(a._id)),
      })),
      round: 1,
      assignedInRound: 0,
      totalActiveAgents,
    };

    if (activeAgents.length === 0) {
      response.message = 'No active field agents available in this branch.';
    }

    return res.status(200).json(response);
  } catch (err) {
    console.error('[adminAssignTasks] getAvailableAgents error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to load available agents.',
    });
  }
};

/**
 * POST /api/v1/admin/assign-tasks/:loanId/assign
 * Body: { staffId }
 */
exports.assignTask = async (req, res) => {
  try {
    const { loanId } = req.params;
    const { staffId } = req.body || {};

    if (!isValidObjectId(loanId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid customer loan ID.',
      });
    }

    if (!isValidObjectId(staffId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid staff ID.',
      });
    }

    const { AdminCustomerLoan, AdminTaskAssignment, Staff } = req.models || {};
    if (!AdminCustomerLoan || !AdminTaskAssignment || !Staff) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
      });
    }

    const [loan, staff] = await Promise.all([
      AdminCustomerLoan.findById(loanId).select('_id memberId').lean(),
      Staff.findOne({ _id: staffId, isActive: true, role: 'field_officer' })
        .select('_id name employeeId')
        .lean(),
    ]);

    if (!loan) {
      return res.status(404).json({
        success: false,
        message: 'Customer loan not found.',
      });
    }

    if (!staff) {
      return res.status(404).json({
        success: false,
        message: 'Active field agent not found in this branch.',
      });
    }

    const alreadyAssignedToCustomer = await AdminTaskAssignment.exists({
      loanRef: loan._id,
      staffId: staff._id,
    });
    if (alreadyAssignedToCustomer) {
      return res.status(409).json({
        success: false,
        message: 'This agent is already assigned to this customer.',
      });
    }

    await AdminTaskAssignment.init();

    let assignment;
    try {
      assignment = await AdminTaskAssignment.create({
        loanRef: loan._id,
        memberId: loan.memberId || '',
        staffId: staff._id,
        staffName: staff.name || '',
        employeeId: staff.employeeId || '',
        assignedBy: req.admin._id,
        assignedByName: req.admin.name || req.admin.phone || 'Admin',
        status: 'Assigned',
        metSessionIds: [],
      });
    } catch (createErr) {
      if (createErr && createErr.code === 11000) {
        return res.status(409).json({
          success: false,
          message: 'This agent is already assigned to this customer.',
        });
      }
      throw createErr;
    }

    const timesAssigned = await AdminTaskAssignment.countDocuments({ loanRef: loan._id });

    return res.status(201).json({
      success: true,
      assignment,
      timesAssigned,
    });
  } catch (err) {
    if (err && err.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'This agent is already assigned to this customer.',
      });
    }
    console.error('[adminAssignTasks] assignTask error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to assign task.',
    });
  }
};

/**
 * GET /api/v1/admin/assign-tasks/:loanId/history
 */
exports.getAssignHistory = async (req, res) => {
  try {
    const { loanId } = req.params;
    if (!isValidObjectId(loanId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid customer loan ID.',
      });
    }

    const { AdminCustomerLoan, AdminTaskAssignment } = req.models || {};
    if (!AdminCustomerLoan || !AdminTaskAssignment) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
      });
    }

    const loan = await AdminCustomerLoan.findById(loanId).select('_id').lean();
    if (!loan) {
      return res.status(404).json({
        success: false,
        message: 'Customer loan not found.',
      });
    }

    const records = await AdminTaskAssignment.find({ loanRef: loan._id })
      .sort({ createdAt: -1 })
      .lean();

    const assignments = records.map((r) => ({
      _id: r._id,
      staffId: r.staffId,
      staffName: r.staffName || '',
      employeeId: r.employeeId || '',
      assignedAt: r.createdAt,
      assignedByName: r.assignedByName || '',
      status: r.status || 'Assigned',
    }));

    return res.status(200).json({
      success: true,
      assignments,
    });
  } catch (err) {
    console.error('[adminAssignTasks] getAssignHistory error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to load assignment history.',
    });
  }
};
