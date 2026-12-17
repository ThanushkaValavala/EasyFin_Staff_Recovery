const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { buildFormPdf, resolveVisitCountsForPdf } = require('../services/formPdf');
const { getPublicBaseUrl, FORM_DOWNLOAD_TTL_SECONDS } = require('./formPdfController');
const { getCustomerVisitDetails } = require('../services/customerVisitStats');
const { parseDateKey } = require('../utils/adminReportsHelper');

function resolveNotPaidFollowUp(followUpMentioned, rawDate) {
  if (followUpMentioned !== true) {
    return { followUpDate: null, followUpGiven: false };
  }
  if (rawDate === null || rawDate === undefined) {
    return { followUpDate: null, followUpGiven: false };
  }
  if (rawDate instanceof Date) {
    if (Number.isNaN(rawDate.getTime())) {
      return { followUpDate: null, followUpGiven: false };
    }
    return { followUpDate: rawDate.toISOString(), followUpGiven: true };
  }
  if (typeof rawDate !== 'string') {
    return { followUpDate: null, followUpGiven: false };
  }
  const trimmed = rawDate.trim();
  if (!trimmed) {
    return { followUpDate: null, followUpGiven: false };
  }
  const parsedKey = parseDateKey(trimmed);
  if (parsedKey) {
    return { followUpDate: parsedKey.dateKey, followUpGiven: true };
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    const d = new Date(trimmed);
    if (!Number.isNaN(d.getTime())) {
      return { followUpDate: trimmed, followUpGiven: true };
    }
  }
  return { followUpDate: null, followUpGiven: false };
}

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

function mapWeekRecoveryStatus(status) {
  if (status === 'Completed') return 'Completed';
  if (status === 'In Progress') return 'In Progress';
  return 'Not yet started';
}

function extractWeekDetails(assignment, staffMap, session, activeSession) {
  if (!assignment) {
    return null;
  }

  const staffDoc = assignment.staffId ? staffMap.get(String(assignment.staffId)) : null;
  const agentName = assignment.staffName || (staffDoc && staffDoc.name) || '';
  const agentEmployeeId = assignment.employeeId || (staffDoc && staffDoc.employeeId) || '';
  const agentPhone = assignment.staffPhone || (staffDoc && staffDoc.phone) || '';

  let effectiveStatus = assignment.status;
  if (effectiveStatus !== 'Completed' && session) {
    effectiveStatus = 'Completed';
  } else if (effectiveStatus !== 'Completed' && activeSession) {
    effectiveStatus = 'In Progress';
  }

  const recoveryStatus = mapWeekRecoveryStatus(effectiveStatus);
  const isCompleted = effectiveStatus === 'Completed';

  let outcome = null;
  let paymentStatus = null;
  let amountPaid = null;
  let customerFollowUpDate = null;
  let followUpGiven = false;
  let agentFollowUpDate = null;
  let promisedAmount = null;
  let remarks = null;
  let submittedAt = null;
  let formAvailable = false;

  if (isCompleted && session) {
    remarks = extractSessionRemarks(session);
    if (session.customerMet === true) {
      outcome = 'Met';
    } else if (session.customerMet === false) {
      outcome = 'Not Met';
    }

    if (outcome === 'Met' && hasSubmittedForm(session)) {
      const rf = pickRecoveryFormFields(session.recoveryForm);
      if (rf) {
        formAvailable = true;
        paymentStatus = rf.paymentStatus || null;
        if (rf.amountPaid !== undefined && rf.amountPaid !== null) {
          amountPaid = rf.amountPaid;
        } else if (rf.amountCollected !== undefined && rf.amountCollected !== null) {
          amountPaid = rf.amountCollected;
        }
        if (paymentStatus === 'PARTIALLY_PAID') {
          promisedAmount = rf.promisedAmount !== undefined ? rf.promisedAmount : null;
          const rawCustDate = rf.promisedPaymentDate || rf.followUpDate || '';
          if (typeof rawCustDate === 'string' && rawCustDate.trim()) {
            customerFollowUpDate = rawCustDate.trim();
            followUpGiven = true;
          }
        } else if (paymentStatus === 'NOT_PAID') {
          const resolved = resolveNotPaidFollowUp(rf.followUpMentioned, rf.followUpDate);
          customerFollowUpDate = resolved.followUpDate;
          followUpGiven = resolved.followUpGiven;
        } else if (!paymentStatus) {
          promisedAmount = rf.promisedAmount !== undefined ? rf.promisedAmount : null;
          const rawLegacyDate = rf.followUpDate || rf.promisedPaymentDate || rf.nextVisitDate || '';
          if (typeof rawLegacyDate === 'string' && rawLegacyDate.trim()) {
            customerFollowUpDate = rawLegacyDate.trim();
            followUpGiven = true;
          }
        }
        submittedAt = rf.submittedAt || session.endTime || null;
      }
    } else if (outcome === 'Not Met') {
      const rawFollowUp = session.nextFollowUpDate;
      if (typeof rawFollowUp === 'string' && rawFollowUp.trim()) {
        agentFollowUpDate = rawFollowUp.trim();
      }
    }
  }

  return {
    assignmentId: assignment._id,
    assignmentStatus: 'Assigned',
    recoveryStatus,
    agent: {
      name: agentName,
      employeeId: agentEmployeeId,
      phone: agentPhone,
    },
    outcome,
    paymentStatus,
    amountPaid,
    customerFollowUpDate,
    followUpGiven,
    agentFollowUpDate,
    promisedAmount,
    remarks,
    submittedAt,
    formAvailable,
  };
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

function hasSubmittedForm(session) {
  return Boolean(
    session &&
    session.recoveryForm &&
    typeof session.recoveryForm === 'object' &&
    Object.keys(session.recoveryForm).length > 0
  );
}

function pickRecoveryFormFields(rf) {
  if (!rf || typeof rf !== 'object') return null;
  const out = {};
  if (rf.amountCollected !== undefined) out.amountCollected = rf.amountCollected;
  if (rf.nextVisitDate !== undefined) out.nextVisitDate = rf.nextVisitDate;
  if (rf.promisedAmount !== undefined) out.promisedAmount = rf.promisedAmount;
  if (rf.addressNotFound !== undefined) out.addressNotFound = rf.addressNotFound;
  if (rf.paymentStatus !== undefined) out.paymentStatus = rf.paymentStatus;
  if (rf.amountPaid !== undefined) out.amountPaid = rf.amountPaid;
  if (rf.promisedPaymentDate !== undefined) out.promisedPaymentDate = rf.promisedPaymentDate;
  if (rf.followUpMentioned !== undefined) out.followUpMentioned = rf.followUpMentioned;
  if (rf.followUpDate !== undefined) out.followUpDate = rf.followUpDate;
  if (rf.customerConversationRemarks !== undefined) out.customerConversationRemarks = rf.customerConversationRemarks;
  if (rf.submittedAt !== undefined) out.submittedAt = rf.submittedAt;
  if (rf.timesAssigned !== undefined) out.timesAssigned = rf.timesAssigned;
  if (rf.timesMet !== undefined) out.timesMet = rf.timesMet;
  return Object.keys(out).length > 0 ? out : null;
}

function isMissingValue(val) {
  return val === null || val === undefined || String(val).trim() === '';
}

function computeTotalEmiAmount(loan) {
  if (!loan) return null;
  const pendingEMI = loan.pendingEMI;
  const approxPendingFine = loan.approxPendingFine;
  if (isMissingValue(pendingEMI) && isMissingValue(approxPendingFine)) {
    return null;
  }
  const emiNum = Number(pendingEMI);
  const fineNum = Number(approxPendingFine);
  const safeEmi = !isMissingValue(pendingEMI) && Number.isFinite(emiNum) ? emiNum : 0;
  const safeFine = !isMissingValue(approxPendingFine) && Number.isFinite(fineNum) ? fineNum : 0;
  return safeEmi + safeFine;
}

function parseNonNegativeAmount(val) {
  if (isMissingValue(val)) return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

function computeReportSummary(loan, metSessions) {
  const totalEmiAmount = computeTotalEmiAmount(loan);

  let amountPaid = 0;
  const seenSessionIds = new Set();
  for (const sess of metSessions || []) {
    if (!sess) continue;
    const sid = sess.sessionId ? String(sess.sessionId) : String(sess._id || '');
    if (sid && seenSessionIds.has(sid)) continue;
    if (sid) seenSessionIds.add(sid);

    if (sess.customerMet === true && hasSubmittedForm(sess)) {
      const rf = sess.recoveryForm;
      const paidVal = !isMissingValue(rf.amountPaid)
        ? parseNonNegativeAmount(rf.amountPaid)
        : parseNonNegativeAmount(rf.amountCollected);
      if (paidVal !== null) {
        amountPaid += paidVal;
      }
    }
  }

  const pendingAmount =
    totalEmiAmount !== null ? Math.max(0, totalEmiAmount - amountPaid) : null;

  return {
    totalEmiAmount,
    amountPaid,
    pendingAmount,
  };
}

/**
 * GET /api/v1/admin/recovery-tasks/:id/status
 * Returns assignment status, assigned agent (name, employeeId), recovery status,
 * report, counts, weeks, and remarks, outcome, recoveryForm, nextFollowUpDate,
 * formAvailable from the latest COMPLETED RecoverySession linked by adminAssignmentId.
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

    const loan = await AdminCustomerLoan.findById(id)
      .select('_id pendingEMI approxPendingFine')
      .lean();
    if (!loan) {
      return res.status(404).json({
        success: false,
        message: 'Recovery task not found.',
      });
    }

    const [assignments, metSessions, visitDetails] = await Promise.all([
      AdminTaskAssignment.find({ loanRef: loan._id })
        .sort({ createdAt: 1, _id: 1 })
        .limit(4)
        .lean(),
      RecoverySession
        ? RecoverySession.find({
            adminLoanRef: loan._id,
            status: 'COMPLETED',
            customerMet: true,
          })
            .select('sessionId customerMet recoveryForm')
            .lean()
        : Promise.resolve([]),
      getCustomerVisitDetails(req.models, String(loan._id)),
    ]);

    const report = computeReportSummary(loan, metSessions);
    const counts = {
      timesAssigned: visitDetails.timesAssigned,
      timesVisited: visitDetails.timesMet,
      timesNotVisited: visitDetails.timesNotVisited,
    };

    const emptyWeeks = [1, 2, 3, 4].map((w) => ({
      weekNumber: w,
      assignmentId: null,
      assignmentStatus: 'Not Assigned',
      recoveryStatus: 'Not yet assigned',
      agent: null,
      outcome: null,
      paymentStatus: null,
      amountPaid: null,
      customerFollowUpDate: null,
      followUpGiven: false,
      agentFollowUpDate: null,
      promisedAmount: null,
      remarks: null,
      submittedAt: null,
      formAvailable: false,
    }));

    if (assignments.length === 0) {
      return res.status(200).json({
        success: true,
        assignmentStatus: 'Not Assigned',
        agent: null,
        recoveryStatus: 'Not Started',
        remarks: null,
        outcome: null,
        recoveryForm: null,
        nextFollowUpDate: null,
        formAvailable: false,
        report,
        counts,
        weeks: emptyWeeks,
      });
    }

    const staffIds = Array.from(
      new Set(assignments.map((a) => (a.staffId ? String(a.staffId) : '')).filter(Boolean))
    );
    const staffMap = new Map();
    if (Staff && staffIds.length > 0) {
      const staffDocs = await Staff.find({ _id: { $in: staffIds } })
        .select('_id name employeeId phone')
        .lean();
      for (const s of staffDocs) {
        staffMap.set(String(s._id), s);
      }
    }

    const assignmentIds = assignments.map((a) => a._id);
    const sessionByAssignmentId = new Map();
    const activeSessionByAssignmentId = new Map();
    if (RecoverySession && assignmentIds.length > 0) {
      const sessions = await RecoverySession.find({
        adminAssignmentId: { $in: assignmentIds },
        status: { $in: ['COMPLETED', 'ACTIVE'] },
      })
        .sort({ endTime: -1, updatedAt: -1, createdAt: -1 })
        .select('adminAssignmentId status visitRemarks notMetReason customerMet recoveryForm nextFollowUpDate endTime')
        .lean();

      for (const sess of sessions) {
        const key = sess.adminAssignmentId ? String(sess.adminAssignmentId) : '';
        if (!key) continue;
        if (sess.status === 'COMPLETED' && !sessionByAssignmentId.has(key)) {
          sessionByAssignmentId.set(key, sess);
        } else if (sess.status === 'ACTIVE' && !activeSessionByAssignmentId.has(key)) {
          activeSessionByAssignmentId.set(key, sess);
        }
      }
    }

    const weeks = [1, 2, 3, 4].map((w, idx) => {
      const asg = assignments[idx] || null;
      if (!asg) return emptyWeeks[idx];
      const sess = sessionByAssignmentId.get(String(asg._id)) || null;
      const activeSess = activeSessionByAssignmentId.get(String(asg._id)) || null;
      return {
        weekNumber: w,
        ...extractWeekDetails(asg, staffMap, sess, activeSess),
      };
    });

    const latestAssignment = assignments[assignments.length - 1];
    const latestStaffDoc = latestAssignment.staffId
      ? staffMap.get(String(latestAssignment.staffId))
      : null;
    const agentName = latestAssignment.staffName || (latestStaffDoc && latestStaffDoc.name) || '';
    const agentEmployeeId =
      latestAssignment.employeeId || (latestStaffDoc && latestStaffDoc.employeeId) || '';

    const latestCompletedSession = sessionByAssignmentId.get(String(latestAssignment._id)) || null;
    const latestActiveSession = activeSessionByAssignmentId.get(String(latestAssignment._id)) || null;
    let latestEffectiveStatus = latestAssignment.status;
    if (latestEffectiveStatus !== 'Completed' && latestCompletedSession) {
      latestEffectiveStatus = 'Completed';
    } else if (latestEffectiveStatus !== 'Completed' && latestActiveSession) {
      latestEffectiveStatus = 'In Progress';
    }
    const recoveryStatus = mapAssignmentRecoveryStatus(latestEffectiveStatus);

    let remarks = null;
    let outcome = null;
    let recoveryForm = null;
    let nextFollowUpDate = null;
    let formAvailable = false;

    if (latestCompletedSession) {
      remarks = extractSessionRemarks(latestCompletedSession);
      if (latestCompletedSession.customerMet === true) {
        outcome = 'Met';
      } else if (latestCompletedSession.customerMet === false) {
        outcome = 'Not Met';
      }

      if (outcome === 'Met' && hasSubmittedForm(latestCompletedSession)) {
        const picked = pickRecoveryFormFields(latestCompletedSession.recoveryForm);
        if (picked) {
          recoveryForm = picked;
          formAvailable = true;
        }
      } else if (outcome === 'Not Met') {
        const rawFollowUp = latestCompletedSession.nextFollowUpDate;
        if (typeof rawFollowUp === 'string' && rawFollowUp.trim()) {
          nextFollowUpDate = rawFollowUp.trim();
        }
      }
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
      outcome,
      recoveryForm,
      nextFollowUpDate,
      formAvailable,
      report,
      counts,
      weeks,
    });
  } catch (err) {
    console.error('[adminRecoveryTasks] getRecoveryTaskStatus error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to load recovery status.',
    });
  }
};

/**
 * GET /api/v1/admin/recovery-tasks/:id/form-link
 * Creates a short-lived (5-minute) admin-marked download link for the latest
 * COMPLETED Met session with a saved form of the latest assignment.
 */
exports.createRecoveryTaskFormLink = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id || !/^[0-9a-fA-F]{24}$/.test(id) || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid recovery task ID.',
      });
    }

    const { AdminCustomerLoan, AdminTaskAssignment, RecoverySession } = req.models || {};
    if (!AdminCustomerLoan || !AdminTaskAssignment || !RecoverySession) {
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
      return res.status(404).json({
        success: false,
        message: 'Submitted recovery form not found.',
      });
    }

    const latestCompletedSession = await RecoverySession.findOne({
      adminAssignmentId: latestAssignment._id,
      status: 'COMPLETED',
    })
      .sort({ endTime: -1, updatedAt: -1, createdAt: -1 })
      .lean();

    if (
      !latestCompletedSession ||
      latestCompletedSession.customerMet !== true ||
      !hasSubmittedForm(latestCompletedSession)
    ) {
      return res.status(404).json({
        success: false,
        message: 'Submitted recovery form not found.',
      });
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      return res.status(500).json({
        success: false,
        message: 'Server configuration error.',
      });
    }

    const token = jwt.sign(
      {
        purpose: 'form-download',
        sessionId: latestCompletedSession.sessionId,
        branch: req.branch,
        admin: true,
      },
      secret,
      { expiresIn: FORM_DOWNLOAD_TTL_SECONDS }
    );

    const url = `${getPublicBaseUrl()}/api/v1/forms/download?token=${encodeURIComponent(token)}`;
    return res.status(200).json({ success: true, url });
  } catch (err) {
    console.error('[adminRecoveryTasks] createRecoveryTaskFormLink error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Could not generate download link.',
    });
  }
};

/**
 * GET /api/v1/admin/recovery-tasks/:id/form-pdf
 * Generates and streams the recovery form PDF for the latest COMPLETED Met session
 * linked to the latest assignment of the given loan in the token's branch.
 */
exports.downloadRecoveryTaskFormPdf = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id || !/^[0-9a-fA-F]{24}$/.test(id) || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid recovery task ID.',
      });
    }

    const { AdminCustomerLoan, AdminTaskAssignment, RecoverySession, Staff } = req.models || {};
    if (!AdminCustomerLoan || !AdminTaskAssignment || !RecoverySession) {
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
      return res.status(404).json({
        success: false,
        message: 'Submitted recovery form not found.',
      });
    }

    const latestCompletedSession = await RecoverySession.findOne({
      adminAssignmentId: latestAssignment._id,
      status: 'COMPLETED',
    })
      .sort({ endTime: -1, updatedAt: -1, createdAt: -1 })
      .lean();

    if (
      !latestCompletedSession ||
      latestCompletedSession.customerMet !== true ||
      !hasSubmittedForm(latestCompletedSession)
    ) {
      return res.status(404).json({
        success: false,
        message: 'Submitted recovery form not found.',
      });
    }

    let agent = null;
    const agentId = latestCompletedSession.agentId || latestCompletedSession.staffId || latestAssignment.staffId;
    if (Staff && agentId) {
      const q = Staff.findById(agentId);
      if (q && typeof q.select === 'function') {
        agent = await q.select('-password').lean();
      } else {
        agent = await q;
      }
    }

    const visitCounts = await resolveVisitCountsForPdf(latestCompletedSession, req.models);
    const pdfBuffer = await buildFormPdf(latestCompletedSession, agent, req.branch, visitCounts);
    const rawSessionId = String(latestCompletedSession.sessionId || latestCompletedSession._id || id);
    const safeSessionId = rawSessionId.replace(/[^A-Za-z0-9_-]/g, '') || id;
    const filename = `EasyFin_Recovery_Form_${safeSessionId}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Session-Id', safeSessionId);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(pdfBuffer);
  } catch (err) {
    console.error('[adminRecoveryTasks] downloadRecoveryTaskFormPdf error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Could not generate recovery form PDF.',
    });
  }
};

exports.extractWeekDetails = extractWeekDetails;
exports.resolveNotPaidFollowUp = resolveNotPaidFollowUp;
