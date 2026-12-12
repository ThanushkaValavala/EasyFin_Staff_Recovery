const mongoose = require('mongoose');

const ROUND_STATE_KEY = 'assignmentRound';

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

    const { AdminCustomerLoan, AdminTaskAssignment, AdminAssignmentRound, Staff } = req.models || {};
    if (!AdminCustomerLoan || !AdminTaskAssignment || !AdminAssignmentRound || !Staff) {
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

    const [existingAssignments, activeAgents, roundDoc] = await Promise.all([
      AdminTaskAssignment.find({ loanRef: loan._id }).select('staffId').lean(),
      Staff.find({ isActive: true, role: 'field_officer' })
        .select('_id name employeeId')
        .sort({ name: 1 })
        .lean(),
      AdminAssignmentRound.findOne({ key: ROUND_STATE_KEY }).lean(),
    ]);

    const totalActiveAgents = activeAgents.length;
    const storedRound =
      roundDoc && Number.isFinite(roundDoc.currentRound) ? roundDoc.currentRound : 1;
    const roundAssignedSet = new Set(
      (roundDoc && Array.isArray(roundDoc.assignedStaffIds) ? roundDoc.assignedStaffIds : []).map(
        (id) => String(id)
      )
    );

    const remainingInStoredRound = activeAgents.filter(
      (a) => !roundAssignedSet.has(String(a._id))
    );
    const isRoundComplete = totalActiveAgents > 0 && remainingInStoredRound.length === 0;

    const effectiveRound = isRoundComplete ? storedRound + 1 : storedRound;
    const effectiveRemaining = isRoundComplete ? activeAgents : remainingInStoredRound;
    const assignedInRound = isRoundComplete
      ? 0
      : totalActiveAgents - remainingInStoredRound.length;

    const customerAssignedSet = new Set(existingAssignments.map((a) => String(a.staffId)));
    const eligibleAgents = effectiveRemaining.filter(
      (a) => !customerAssignedSet.has(String(a._id))
    );

    const response = {
      success: true,
      agents: eligibleAgents.map((a) => ({
        _id: a._id,
        name: a.name || '',
        employeeId: a.employeeId || '',
      })),
      round: effectiveRound,
      assignedInRound,
      totalActiveAgents,
    };

    if (eligibleAgents.length === 0) {
      response.message =
        totalActiveAgents === 0
          ? 'No active field agents available in this branch.'
          : assignedInRound === 0
          ? 'All agents are already assigned to this customer.'
          : 'No eligible agents remaining in the current round for this customer.';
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

    const { AdminCustomerLoan, AdminTaskAssignment, AdminAssignmentRound, Staff } = req.models || {};
    if (!AdminCustomerLoan || !AdminTaskAssignment || !AdminAssignmentRound || !Staff) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
      });
    }

    const [loan, staff, activeAgents] = await Promise.all([
      AdminCustomerLoan.findById(loanId).select('_id memberId').lean(),
      Staff.findOne({ _id: staffId, isActive: true, role: 'field_officer' })
        .select('_id name employeeId')
        .lean(),
      Staff.find({ isActive: true, role: 'field_officer' }).select('_id').lean(),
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

    await Promise.all([AdminTaskAssignment.init(), AdminAssignmentRound.init()]);

    try {
      await AdminAssignmentRound.updateOne(
        { key: ROUND_STATE_KEY },
        { $setOnInsert: { key: ROUND_STATE_KEY, currentRound: 1, assignedStaffIds: [] } },
        { upsert: true }
      );
    } catch (upsertErr) {
      if (!upsertErr || upsertErr.code !== 11000) {
        throw upsertErr;
      }
    }

    let claimedRound = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const roundState = await AdminAssignmentRound.findOne({ key: ROUND_STATE_KEY }).lean();
      if (!roundState) {
        continue;
      }

      const roundAssignedSet = new Set(
        (Array.isArray(roundState.assignedStaffIds) ? roundState.assignedStaffIds : []).map((id) =>
          String(id)
        )
      );
      const isRoundComplete =
        activeAgents.length > 0 && activeAgents.every((a) => roundAssignedSet.has(String(a._id)));

      if (!isRoundComplete) {
        if (roundAssignedSet.has(String(staff._id))) {
          return res.status(409).json({
            success: false,
            message: 'This agent has already been assigned in the current round.',
          });
        }

        const claimed = await AdminAssignmentRound.findOneAndUpdate(
          {
            key: ROUND_STATE_KEY,
            currentRound: roundState.currentRound,
            assignedStaffIds: { $ne: staff._id },
          },
          { $addToSet: { assignedStaffIds: staff._id } },
          { new: true }
        ).lean();

        if (claimed) {
          claimedRound = claimed.currentRound;
          break;
        }

        const latest = await AdminAssignmentRound.findOne({ key: ROUND_STATE_KEY }).lean();
        if (latest && latest.currentRound === roundState.currentRound) {
          return res.status(409).json({
            success: false,
            message: 'This agent has already been assigned in the current round.',
          });
        }
      } else {
        const claimed = await AdminAssignmentRound.findOneAndUpdate(
          {
            key: ROUND_STATE_KEY,
            currentRound: roundState.currentRound,
          },
          {
            $set: {
              currentRound: roundState.currentRound + 1,
              assignedStaffIds: [staff._id],
            },
          },
          { new: true }
        ).lean();

        if (claimed) {
          claimedRound = claimed.currentRound;
          break;
        }
      }
    }

    if (claimedRound === null) {
      return res.status(409).json({
        success: false,
        message: 'This agent is not eligible in the current round.',
      });
    }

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
        round: claimedRound,
        metSessionIds: [],
      });
    } catch (createErr) {
      await AdminAssignmentRound.updateOne(
        { key: ROUND_STATE_KEY, currentRound: claimedRound },
        { $pull: { assignedStaffIds: staff._id } }
      ).catch(() => {});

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
