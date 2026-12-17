const mongoose = require('mongoose');
const { buildCombinedFeedbackPdf } = require('../services/combinedFeedbackPdf');
const { buildRecoveryRegisterExcel } = require('../services/recoveryRegisterExcel');
const {
  MAX_WEEKS,
  mapAssignmentsToWeeks,
  isSubmittedFeedbackSession,
  dedupeSessions,
  sortSessionsChronologically,
  extractFeedbackEntry,
} = require('../services/recoveryExportHelper');

function sanitizeFilenamePart(value, fallback) {
  const cleaned = String(value || '').replace(/[^A-Za-z0-9_-]/g, '');
  return cleaned || fallback;
}

/**
 * GET /api/v1/admin/recovery-tasks/:id/combined-feedback.pdf
 * Generates and streams a multi-page combined agent feedback PDF for one customer
 * across Week 1..Week 4 using the authenticated Admin's branch database (req.models).
 */
exports.downloadCombinedFeedbackPdf = async (req, res) => {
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

    const loan = await AdminCustomerLoan.findById(id)
      .select('_id name memberId')
      .lean();
    if (!loan) {
      return res.status(404).json({
        success: false,
        message: 'Recovery task not found.',
      });
    }

    const assignments = await AdminTaskAssignment.find({ loanRef: loan._id })
      .select('_id loanRef staffId staffName employeeId weekNumber status createdAt')
      .sort({ createdAt: 1, _id: 1 })
      .lean();

    if (!assignments || assignments.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No submitted agent feedback available for this customer.',
      });
    }

    const assignmentIds = assignments.map((a) => a._id);
    const staffIds = Array.from(
      new Set(assignments.map((a) => (a.staffId ? String(a.staffId) : '')).filter(Boolean))
    );

    const [staffDocs, sessions] = await Promise.all([
      Staff && staffIds.length > 0
        ? Staff.find({ _id: { $in: staffIds } })
            .select('_id name employeeId')
            .lean()
        : Promise.resolve([]),
      RecoverySession.find({
        adminAssignmentId: { $in: assignmentIds },
        status: 'COMPLETED',
      })
        .select(
          'sessionId adminAssignmentId status customerMet customerNames visitRemarks notMetReason rawRemarks nlpSummary nextFollowUpDate recoveryForm endTime updatedAt createdAt'
        )
        .sort({ endTime: 1, createdAt: 1, _id: 1 })
        .lean(),
    ]);

    const staffMap = new Map();
    for (const s of staffDocs || []) {
      staffMap.set(String(s._id), s);
    }

    const sessionsByAssignmentId = new Map();
    for (const sess of sessions || []) {
      const key = sess.adminAssignmentId ? String(sess.adminAssignmentId) : '';
      if (!key) continue;
      if (!sessionsByAssignmentId.has(key)) {
        sessionsByAssignmentId.set(key, []);
      }
      sessionsByAssignmentId.get(key).push(sess);
    }

    const weekSlots = mapAssignmentsToWeeks(assignments);
    const weeklySections = [];

    for (let w = 1; w <= MAX_WEEKS; w += 1) {
      const weekAssignments = weekSlots.get(w) || [];
      if (weekAssignments.length === 0) continue;

      const weekSessions = [];
      for (const asg of weekAssignments) {
        const asgSessions = (sessionsByAssignmentId.get(String(asg._id)) || []).filter(
          isSubmittedFeedbackSession
        );
        for (const sess of asgSessions) {
          weekSessions.push({ asg, sess });
        }
      }

      if (weekSessions.length === 0) continue;

      const dedupedSessions = dedupeSessions(weekSessions.map((item) => item.sess));
      const asgBySessKey = new Map();
      for (const item of weekSessions) {
        const key = item.sess.sessionId
          ? `sid:${item.sess.sessionId}`
          : `id:${String(item.sess._id || '')}`;
        if (!asgBySessKey.has(key)) {
          asgBySessKey.set(key, item.asg);
        }
      }

      const sortedSessions = sortSessionsChronologically(dedupedSessions);
      const entries = sortedSessions.map((sess) => {
        const key = sess.sessionId ? `sid:${sess.sessionId}` : `id:${String(sess._id || '')}`;
        const asg = asgBySessKey.get(key);
        return extractFeedbackEntry(w, asg, sess, staffMap);
      });

      if (entries.length > 0) {
        weeklySections.push({ weekNumber: w, entries });
      }
    }

    if (weeklySections.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No submitted agent feedback available for this customer.',
      });
    }

    const pdfBuffer = await buildCombinedFeedbackPdf({
      loan,
      branch: req.branch,
      weeklySections,
    });

    const safeLoanId = sanitizeFilenamePart(loan.memberId, id);
    const filename = `Recovery_Feedback_${safeLoanId}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', pdfBuffer.length);
    res.setHeader('X-Loan-Id', safeLoanId);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(pdfBuffer);
  } catch (err) {
    console.error('[adminRecoveryExports] downloadCombinedFeedbackPdf error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Could not generate combined agent feedback PDF.',
    });
  }
};

/**
 * GET /api/v1/admin/recovery-register/export.xlsx
 * Generates and streams the branch-specific Recovery Register .xlsx workbook
 * directly from the authenticated Admin's branch database (req.models).
 */
exports.exportRecoveryRegisterExcel = async (req, res) => {
  try {
    const { AdminCustomerLoan, AdminTaskAssignment, RecoverySession } = req.models || {};
    if (!AdminCustomerLoan || !AdminTaskAssignment || !RecoverySession) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
      });
    }

    const xlsxBuffer = await buildRecoveryRegisterExcel(req.models);
    const safeBranch = sanitizeFilenamePart(String(req.branch || 'Branch').replace(/\s+/g, ''), 'Branch');
    const filename = `Recovery_Register_${safeBranch}.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', xlsxBuffer.length);
    res.setHeader('X-Branch', String(req.branch || ''));
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(xlsxBuffer);
  } catch (err) {
    console.error('[adminRecoveryExports] exportRecoveryRegisterExcel error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Could not generate recovery register Excel workbook.',
    });
  }
};
