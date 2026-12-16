const mongoose = require('mongoose');

const MAX_WEEKLY_ASSIGNMENTS = 4;
const ASSIGN_LOCK_TTL_MS = 15000;
const MSG_MAX_ASSIGNMENTS = 'Maximum of four weekly assignments reached for this customer';
const MSG_UNFINISHED_PREVIOUS = 'Complete the previous recovery before assigning the next week';

function isValidObjectId(id) {
  return Boolean(
    id &&
    /^[0-9a-fA-F]{24}$/.test(String(id)) &&
    mongoose.Types.ObjectId.isValid(String(id))
  );
}

function mapAssignmentStatusLabel(status) {
  if (status === 'Completed') return 'Completed';
  if (status === 'In Progress') return 'Active';
  return 'Not Yet Started';
}

function orderAssignmentsChronologically(assignments) {
  return [...assignments].sort((a, b) => {
    const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (tA !== tB) return tA - tB;
    return String(a._id || '').localeCompare(String(b._id || ''));
  });
}

function computeWeeklyAssignmentState(assignments) {
  const ordered = orderAssignmentsChronologically(assignments);
  const timesAssigned = ordered.length;
  const customersMet = ordered.reduce(
    (sum, item) => sum + (Array.isArray(item.metSessionIds) ? item.metSessionIds.length : 0),
    0
  );

  const hasUnfinished = ordered.some((a) => a.status !== 'Completed');
  let canAssign = false;
  let nextWeek = null;
  let blockedReason = null;

  if (timesAssigned >= MAX_WEEKLY_ASSIGNMENTS) {
    canAssign = false;
    nextWeek = null;
    blockedReason = MSG_MAX_ASSIGNMENTS;
  } else if (hasUnfinished) {
    canAssign = false;
    nextWeek = null;
    blockedReason = MSG_UNFINISHED_PREVIOUS;
  } else {
    canAssign = true;
    nextWeek = timesAssigned + 1;
    blockedReason = null;
  }

  // Place assignments with valid weekNumber first, then legacy ones in createdAt order
  const weekSlots = new Map();
  const unslotted = [];
  for (const a of ordered) {
    const wn = Number(a.weekNumber);
    if (Number.isInteger(wn) && wn >= 1 && wn <= MAX_WEEKLY_ASSIGNMENTS && !weekSlots.has(wn)) {
      weekSlots.set(wn, a);
    } else {
      unslotted.push(a);
    }
  }
  for (const a of unslotted) {
    for (let w = 1; w <= MAX_WEEKLY_ASSIGNMENTS; w += 1) {
      if (!weekSlots.has(w)) {
        weekSlots.set(w, a);
        break;
      }
    }
  }

  const weeks = [];
  for (let w = 1; w <= MAX_WEEKLY_ASSIGNMENTS; w += 1) {
    const asg = weekSlots.get(w);
    if (asg) {
      weeks.push({
        week: w,
        state: 'assigned',
        assignmentStatus: mapAssignmentStatusLabel(asg.status),
        agentName: asg.staffName || '',
        employeeId: asg.employeeId || '',
      });
    } else if (canAssign && w === nextWeek) {
      weeks.push({
        week: w,
        state: 'available',
        assignmentStatus: null,
      });
    } else {
      weeks.push({
        week: w,
        state: 'locked',
        assignmentStatus: null,
      });
    }
  }

  return {
    timesAssigned,
    customersMet,
    weeks,
    canAssign,
    nextWeek,
    blockedReason,
  };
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
    const { AdminCustomerLoan, AdminTaskAssignment, RecoverySession, Staff } = req.models || {};
    if (!AdminCustomerLoan || !AdminTaskAssignment) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
      });
    }

    const [records, allLoans] = await Promise.all([
      AdminTaskAssignment.find({}).sort({ createdAt: -1, _id: -1 }).lean(),
      AdminCustomerLoan.find({}).select('_id name memberId location').sort({ memberId: 1 }).lean(),
    ]);

    const loanMap = new Map();
    for (const loan of allLoans) {
      loanMap.set(String(loan._id), loan);
    }

    const staffIds = Array.from(
      new Set(records.map((r) => (r.staffId ? String(r.staffId) : '')).filter(Boolean))
    );
    const staffMap = new Map();
    if (Staff && staffIds.length > 0) {
      const staffDocs = await Staff.find({ _id: { $in: staffIds } })
        .select('_id name employeeId')
        .lean();
      for (const s of staffDocs) {
        staffMap.set(String(s._id), s);
      }
    }

    const assignmentIds = records.map((r) => r._id).filter(Boolean);
    const loanIds = allLoans.map((l) => l._id).filter(Boolean);
    const completedSessionByAssignmentId = new Map();
    const activeSessionByAssignmentId = new Map();
    const loansWithRecoveryAttempt = new Set();

    if (RecoverySession && (assignmentIds.length > 0 || loanIds.length > 0)) {
      const orConditions = [];
      if (assignmentIds.length > 0) {
        orConditions.push({ adminAssignmentId: { $in: assignmentIds } });
      }
      if (loanIds.length > 0) {
        orConditions.push({ adminLoanRef: { $in: loanIds } });
      }
      const sessions = await RecoverySession.find({ $or: orConditions })
        .sort({ endTime: -1, updatedAt: -1, createdAt: -1 })
        .select('adminAssignmentId adminLoanRef status customerMet recoveryForm nextFollowUpDate endTime updatedAt createdAt')
        .lean();

      for (const sess of sessions) {
        if (sess.adminLoanRef && sess.status !== 'CANCELLED') {
          loansWithRecoveryAttempt.add(String(sess.adminLoanRef));
        }
        const key = sess.adminAssignmentId ? String(sess.adminAssignmentId) : '';
        if (!key) continue;
        if (sess.status === 'COMPLETED' && !completedSessionByAssignmentId.has(key)) {
          completedSessionByAssignmentId.set(key, sess);
        } else if (sess.status === 'ACTIVE' && !activeSessionByAssignmentId.has(key)) {
          activeSessionByAssignmentId.set(key, sess);
        }
      }
    }

    const assignedLoanIds = new Set();

    const assignments = records.map((r) => {
      const loan = r.loanRef ? loanMap.get(String(r.loanRef)) : null;
      if (r.loanRef) {
        assignedLoanIds.add(String(r.loanRef));
      }
      const staffDoc = r.staffId ? staffMap.get(String(r.staffId)) : null;
      const staffName = r.staffName || (staffDoc && staffDoc.name) || '';
      const employeeId = r.employeeId || (staffDoc && staffDoc.employeeId) || '';

      const completedSess = completedSessionByAssignmentId.get(String(r._id)) || null;
      const activeSess = activeSessionByAssignmentId.get(String(r._id)) || null;

      let category = 'not_yet_recovered';
      let completedAt = null;
      let outcome = null;
      let paymentStatus = null;
      let amountPaid = null;
      let promisedAmount = null;
      let followUpDate = null;

      if (r.status === 'Completed' || completedSess) {
        const rf =
          completedSess &&
          completedSess.recoveryForm &&
          typeof completedSess.recoveryForm === 'object'
            ? completedSess.recoveryForm
            : null;
        if (completedSess) {
          if (completedSess.customerMet === true) outcome = 'Met';
          else if (completedSess.customerMet === false) outcome = 'Not Met';
        }
        paymentStatus = (rf && rf.paymentStatus) || null;
        completedAt =
          r.completedAt ||
          (completedSess && (completedSess.endTime || (rf && rf.submittedAt) || completedSess.updatedAt)) ||
          r.updatedAt ||
          null;

        if (outcome === 'Met' && paymentStatus === 'FULLY_PAID') {
          category = 'completed';
          if (rf.amountPaid !== undefined && rf.amountPaid !== null) {
            amountPaid = rf.amountPaid;
          } else if (rf.amountCollected !== undefined && rf.amountCollected !== null) {
            amountPaid = rf.amountCollected;
          }
        } else {
          category = 'follow_up';
          if (paymentStatus === 'PARTIALLY_PAID' && rf) {
            if (rf.amountPaid !== undefined && rf.amountPaid !== null) {
              amountPaid = rf.amountPaid;
            } else if (rf.amountCollected !== undefined && rf.amountCollected !== null) {
              amountPaid = rf.amountCollected;
            }
            if (rf.promisedAmount !== undefined && rf.promisedAmount !== null) {
              promisedAmount = rf.promisedAmount;
            }
            const rawCustDate = rf.promisedPaymentDate || '';
            if (typeof rawCustDate === 'string' && rawCustDate.trim()) {
              followUpDate = rawCustDate.trim();
            }
          } else if (paymentStatus === 'NOT_PAID' && rf) {
            amountPaid = 0;
            if (rf.followUpMentioned === true) {
              const rawCustDate = rf.followUpDate || '';
              if (typeof rawCustDate === 'string' && rawCustDate.trim()) {
                followUpDate = rawCustDate.trim();
              }
            }
          } else if (outcome === 'Not Met' && completedSess) {
            const rawFollowUp = completedSess.nextFollowUpDate;
            if (typeof rawFollowUp === 'string' && rawFollowUp.trim()) {
              followUpDate = rawFollowUp.trim();
            }
          }
        }
      } else if (r.status === 'In Progress' || activeSess) {
        category = 'ongoing';
      } else if (Array.isArray(r.metSessionIds) && r.metSessionIds.length > 0) {
        category = 'follow_up';
      } else {
        category = 'not_yet_recovered';
      }

      if (category !== 'not_yet_recovered' && r.loanRef) {
        loansWithRecoveryAttempt.add(String(r.loanRef));
      }

      return {
        _id: r._id,
        loanRef: r.loanRef,
        customerName: (loan && loan.name) || '',
        memberId: r.memberId || (loan && loan.memberId) || '',
        location: (loan && loan.location) || '',
        staffId: r.staffId,
        staffName,
        employeeId,
        weekNumber: r.weekNumber || null,
        assignedAt: r.createdAt,
        completedAt,
        assignedByName: r.assignedByName || '',
        status: r.status || 'Assigned',
        category,
        outcome,
        paymentStatus,
        amountPaid,
        promisedAmount,
        followUpDate,
      };
    });

    const unassignedCustomers = allLoans
      .filter(
        (loan) =>
          !assignedLoanIds.has(String(loan._id)) &&
          !loansWithRecoveryAttempt.has(String(loan._id))
      )
      .map((loan) => ({
        _id: `unassigned-${loan._id}`,
        loanRef: loan._id,
        customerName: loan.name || '',
        memberId: loan.memberId || '',
        location: loan.location || '',
        staffId: null,
        staffName: '',
        employeeId: '',
        weekNumber: null,
        assignedAt: null,
        completedAt: null,
        assignedByName: '',
        status: 'Not Yet Recovered',
        category: 'not_yet_recovered',
        outcome: null,
        paymentStatus: null,
        amountPaid: null,
        promisedAmount: null,
        followUpDate: null,
      }));

    return res.status(200).json({
      success: true,
      branch: req.branch,
      assignments,
      unassignedCustomers,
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
      .select('staffName employeeId weekNumber status metSessionIds createdAt')
      .sort({ createdAt: 1, _id: 1 })
      .lean();

    const {
      timesAssigned,
      customersMet,
      weeks,
      canAssign,
      nextWeek,
      blockedReason,
    } = computeWeeklyAssignmentState(assignments);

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
      weeks,
      canAssign,
      nextWeek,
      blockedReason,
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

    const now = new Date();
    const lockExpiry = new Date(now.getTime() + ASSIGN_LOCK_TTL_MS);

    const loan = await AdminCustomerLoan.findOneAndUpdate(
      {
        _id: loanId,
        $or: [
          { assignLockUntil: { $exists: false } },
          { assignLockUntil: null },
          { assignLockUntil: { $lte: now } },
        ],
      },
      { $set: { assignLockUntil: lockExpiry } },
      { new: true, select: '_id memberId' }
    ).lean();

    if (!loan) {
      const loanExists = await AdminCustomerLoan.exists({ _id: loanId });
      if (!loanExists) {
        return res.status(404).json({
          success: false,
          message: 'Customer loan not found.',
        });
      }
      const currentCount = await AdminTaskAssignment.countDocuments({ loanRef: loanId });
      return res.status(409).json({
        success: false,
        message: currentCount >= MAX_WEEKLY_ASSIGNMENTS ? MSG_MAX_ASSIGNMENTS : MSG_UNFINISHED_PREVIOUS,
      });
    }

    try {
      const staff = await Staff.findOne({ _id: staffId, isActive: true, role: 'field_officer' })
        .select('_id name employeeId phone')
        .lean();

      if (!staff) {
        return res.status(404).json({
          success: false,
          message: 'Active field agent not found in this branch.',
        });
      }

      const existingAssignments = await AdminTaskAssignment.find({ loanRef: loan._id })
        .select('status weekNumber createdAt')
        .sort({ createdAt: 1, _id: 1 })
        .lean();

      if (existingAssignments.length >= MAX_WEEKLY_ASSIGNMENTS) {
        return res.status(409).json({
          success: false,
          message: MSG_MAX_ASSIGNMENTS,
        });
      }

      if (existingAssignments.some((a) => a.status !== 'Completed')) {
        return res.status(409).json({
          success: false,
          message: MSG_UNFINISHED_PREVIOUS,
        });
      }

      const weekNumber = existingAssignments.length + 1;
      const rawWeekNumber = req.body && req.body.weekNumber;
      if (rawWeekNumber !== undefined && rawWeekNumber !== null && rawWeekNumber !== '') {
        const parsedWeek = Number(rawWeekNumber);
        if (!Number.isInteger(parsedWeek) || parsedWeek !== weekNumber) {
          return res.status(400).json({
            success: false,
            message: `Invalid weekNumber. Expected Week ${weekNumber}.`,
          });
        }
      }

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

      const timesAssigned = weekNumber;

      return res.status(201).json({
        success: true,
        assignment,
        timesAssigned,
        weekNumber,
      });
    } finally {
      await AdminCustomerLoan.updateOne(
        { _id: loanId, assignLockUntil: lockExpiry },
        { $unset: { assignLockUntil: '' } }
      ).catch(() => {});
    }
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

exports.computeWeeklyAssignmentState = computeWeeklyAssignmentState;
