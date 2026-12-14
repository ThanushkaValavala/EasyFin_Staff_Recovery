const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { buildFormPdf, resolveVisitCountsForPdf } = require('../services/formPdf');
const { getPublicBaseUrl, FORM_DOWNLOAD_TTL_SECONDS } = require('./formPdfController');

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

/**
 * GET /api/v1/admin/recovery-tasks/:id/status
 * Returns assignment status, assigned agent (name, employeeId), recovery status,
 * and remarks, outcome, recoveryForm, nextFollowUpDate, formAvailable
 * from the latest COMPLETED RecoverySession linked by adminAssignmentId.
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
        outcome: null,
        recoveryForm: null,
        nextFollowUpDate: null,
        formAvailable: false,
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
    let outcome = null;
    let recoveryForm = null;
    let nextFollowUpDate = null;
    let formAvailable = false;

    if (RecoverySession) {
      const latestCompletedSession = await RecoverySession.findOne({
        adminAssignmentId: latestAssignment._id,
        status: 'COMPLETED',
      })
        .sort({ endTime: -1, updatedAt: -1, createdAt: -1 })
        .select('visitRemarks notMetReason customerMet recoveryForm nextFollowUpDate')
        .lean();

      remarks = extractSessionRemarks(latestCompletedSession);

      if (latestCompletedSession) {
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
