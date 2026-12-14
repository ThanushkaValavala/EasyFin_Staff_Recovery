const mongoose = require('mongoose');

function isValidObjectId(id) {
  return Boolean(
    id &&
    /^[0-9a-fA-F]{24}$/.test(String(id)) &&
    mongoose.Types.ObjectId.isValid(String(id))
  );
}

/**
 * GET /api/v1/admin/assign-tasks/customers
 * Returns all customers registered under the authenticated admin's branch.
 */
exports.listAssignCustomers = async (req, res) => {
  try {
    const { AdminCustomerLoan } = req.models || {};
    if (!AdminCustomerLoan) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
      });
    }

    const customers = await AdminCustomerLoan.find({})
      .select('_id name memberId location mobileNo')
      .sort({ memberId: 1 })
      .lean();

    return res.status(200).json({
      success: true,
      branch: req.branch,
      count: customers.length,
      customers: customers.map((c) => ({
        _id: c._id,
        name: c.name || '',
        memberId: c.memberId || '',
        location: c.location || '',
        mobileNo: c.mobileNo || '',
      })),
    });
  } catch (err) {
    console.error('[adminAssignTasks] listAssignCustomers error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to load branch customers.',
    });
  }
};

/**
 * GET /api/v1/admin/assign-tasks/history
 * Returns all assignment history records for the authenticated admin's branch,
 * enriched with customer name and Loan ID (memberId).
 */
exports.listAllAssignHistory = async (req, res) => {
  try {
    const { AdminCustomerLoan, AdminTaskAssignment } = req.models || {};
    if (!AdminCustomerLoan || !AdminTaskAssignment) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
      });
    }

    const records = await AdminTaskAssignment.find({})
      .sort({ createdAt: -1, _id: -1 })
      .lean();

    const loanIds = Array.from(
      new Set(records.map((r) => (r.loanRef ? String(r.loanRef) : '')).filter(Boolean))
    );

    const loanMap = new Map();
    if (loanIds.length > 0) {
      const loans = await AdminCustomerLoan.find({ _id: { $in: loanIds } })
        .select('_id name memberId location')
        .lean();
      for (const loan of loans) {
        loanMap.set(String(loan._id), loan);
      }
    }

    const assignments = records.map((r) => {
      const loan = r.loanRef ? loanMap.get(String(r.loanRef)) : null;
      return {
        _id: r._id,
        loanRef: r.loanRef,
        customerName: (loan && loan.name) || '',
        memberId: r.memberId || (loan && loan.memberId) || '',
        location: (loan && loan.location) || '',
        staffId: r.staffId,
        staffName: r.staffName || '',
        employeeId: r.employeeId || '',
        staffPhone: r.staffPhone || '',
        weekNumber: r.weekNumber || null,
        assignedAt: r.createdAt,
        assignedByName: r.assignedByName || '',
        status: r.status || 'Assigned',
      };
    });

    return res.status(200).json({
      success: true,
      branch: req.branch,
      assignments,
    });
  } catch (err) {
    console.error('[adminAssignTasks] listAllAssignHistory error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to load assignment history.',
    });
  }
};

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

    const [existingCount, activeAgents] = await Promise.all([
      AdminTaskAssignment.countDocuments({ loanRef: loan._id }),
      Staff.find({ isActive: true, role: 'field_officer' })
        .select('_id name employeeId phone')
        .sort({ name: 1 })
        .lean(),
    ]);

    const totalActiveAgents = activeAgents.length;

    const response = {
      success: true,
      agents: activeAgents.map((a) => ({
        _id: a._id,
        name: a.name || '',
        employeeId: a.employeeId || '',
        phone: a.phone || '',
        alreadyAssignedToThisLoan: false,
      })),
      timesAssigned: existingCount,
      maxAssignments: 4,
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
        .select('_id name employeeId phone')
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

    const existingCount = await AdminTaskAssignment.countDocuments({ loanRef: loan._id });
    if (existingCount >= 4) {
      return res.status(400).json({
        success: false,
        message: 'Maximum of 4 weekly assignments already reached for this customer.',
      });
    }

    const weekNumber = existingCount + 1;
    const assignment = await AdminTaskAssignment.create({
      loanRef: loan._id,
      memberId: loan.memberId || '',
      staffId: staff._id,
      staffName: staff.name || '',
      employeeId: staff.employeeId || '',
      staffPhone: staff.phone || '',
      weekNumber,
      assignedBy: req.admin._id,
      assignedByName: req.admin.name || req.admin.phone || 'Admin',
      status: 'Assigned',
      metSessionIds: [],
    });

    const timesAssigned = await AdminTaskAssignment.countDocuments({ loanRef: loan._id });

    return res.status(201).json({
      success: true,
      assignment,
      timesAssigned,
    });
  } catch (err) {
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
      staffPhone: r.staffPhone || '',
      weekNumber: r.weekNumber || null,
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
