const { buildXlsxWorkbook } = require('./xlsxBuilder');
const {
  MAX_WEEKS,
  isMissing,
  formatDateIST,
  formatINRUnicode,
  mapAssignmentsToWeeks,
  isSubmittedFeedbackSession,
  dedupeSessions,
  sortSessionsChronologically,
  resolveAgentInfo,
  extractFeedbackEntry,
} = require('./recoveryExportHelper');

function buildRegisterColumns() {
  const cols = [
    { header: 'Customer Name', styleIndex: 1, minWidth: 20, maxWidth: 32 },
    { header: 'Loan ID', styleIndex: 1, minWidth: 15, maxWidth: 22 },
  ];

  for (let w = 1; w <= MAX_WEEKS; w += 1) {
    const styleIdx = w + 1; // 2..5 for Week 1..4 distinct header colors
    cols.push(
      { header: `Week ${w} \u2013 Assigned Date`, styleIndex: styleIdx, minWidth: 16, maxWidth: 22 },
      { header: `Week ${w} \u2013 Agent Name`, styleIndex: styleIdx, minWidth: 18, maxWidth: 28 },
      { header: `Week ${w} \u2013 Agent ID`, styleIndex: styleIdx, minWidth: 14, maxWidth: 20 },
      { header: `Week ${w} \u2013 Assignment Status`, styleIndex: styleIdx, minWidth: 18, maxWidth: 24 },
      { header: `Week ${w} \u2013 Customer Outcome`, styleIndex: styleIdx, minWidth: 18, maxWidth: 24 },
      { header: `Week ${w} \u2013 Recovery Details`, styleIndex: styleIdx, minWidth: 28, maxWidth: 48 }
    );
  }

  return cols;
}

function formatEntryRecoveryDetails(entry) {
  const lines = [];

  if (entry.customerMet === true) {
    if (entry.paymentStatus === 'FULLY_PAID') {
      lines.push('Fully Paid');
      if (!isMissing(entry.amountPaid)) {
        lines.push(`Amount Paid: ${formatINRUnicode(entry.amountPaid)}`);
      }
    } else if (entry.paymentStatus === 'PARTIALLY_PAID') {
      lines.push('Partially Paid');
      if (!isMissing(entry.amountPaid)) {
        lines.push(`Amount Paid: ${formatINRUnicode(entry.amountPaid)}`);
      }
      if (!isMissing(entry.promisedAmount)) {
        lines.push(`Promised Amount: ${formatINRUnicode(entry.promisedAmount)}`);
      }
      if (entry.customerFollowUpDate) {
        const fDate = formatDateIST(entry.customerFollowUpDate) || entry.customerFollowUpDate;
        lines.push(`Follow-up Date: ${fDate}`);
      }
    } else if (entry.paymentStatus === 'NOT_PAID') {
      lines.push('Money Not Paid');
      if (entry.followUpGiven && entry.customerFollowUpDate) {
        const fDate = formatDateIST(entry.customerFollowUpDate) || entry.customerFollowUpDate;
        lines.push(`Follow-up Date: ${fDate}`);
      } else {
        lines.push('Follow-up Date: Not given by the customer.');
      }
    } else {
      if (!isMissing(entry.amountPaid)) {
        lines.push(`Amount Paid: ${formatINRUnicode(entry.amountPaid)}`);
      }
      if (!isMissing(entry.promisedAmount)) {
        lines.push(`Promised Amount: ${formatINRUnicode(entry.promisedAmount)}`);
      }
      if (entry.customerFollowUpDate) {
        const fDate = formatDateIST(entry.customerFollowUpDate) || entry.customerFollowUpDate;
        lines.push(`Follow-up Date: ${fDate}`);
      }
    }

    const remarks = entry.conversationRemarks || entry.visitRemarks;
    if (remarks) {
      lines.push(`Remarks: ${remarks}`);
    }
  } else if (entry.customerMet === false) {
    if (entry.agentFollowUpDate) {
      const fDate = formatDateIST(entry.agentFollowUpDate) || entry.agentFollowUpDate;
      lines.push(`Follow-up Date: ${fDate}`);
    }
    const reason = entry.notMetReason || entry.visitRemarks;
    if (reason) {
      lines.push(`Remarks: ${reason}`);
    }
    if (lines.length === 0) {
      lines.push('Customer Not Met');
    }
  }

  return lines.join('\n');
}

function formatAssignmentStatus(status) {
  const normalized = String(status || '').trim().toLowerCase();
  if (!normalized) return '';
  if (normalized === 'assigned') return 'Not Yet Started';
  if (normalized === 'in progress' || normalized === 'active') return 'Active / In Progress';
  if (normalized === 'completed') return 'Completed';
  return String(status).trim();
}

function buildWeekCells(weekNumber, weekAssignments, sessionsByAssignmentId, staffMap) {
  if (!weekAssignments || weekAssignments.length === 0) {
    return ['', '', '', '', '', ''];
  }

  const assignedDates = [];
  const agentNames = [];
  const agentIds = [];
  const assignmentStatuses = [];
  const outcomes = [];
  const detailBlocks = [];

  for (const asg of weekAssignments) {
    const { agentName, employeeId } = resolveAgentInfo(asg, staffMap);
    assignedDates.push(formatDateIST(asg.createdAt) || '');
    agentNames.push(agentName || '');
    agentIds.push(employeeId || '');
    assignmentStatuses.push(formatAssignmentStatus(asg.status));

    const rawSessions = sessionsByAssignmentId.get(String(asg._id)) || [];
    const submittedSessions = sortSessionsChronologically(
      dedupeSessions(rawSessions.filter(isSubmittedFeedbackSession))
    );

    for (const sess of submittedSessions) {
      const entry = extractFeedbackEntry(weekNumber, asg, sess, staffMap);
      if (entry.customerOutcome) {
        outcomes.push(entry.customerOutcome);
      }
      const detailsText = formatEntryRecoveryDetails(entry);
      if (detailsText) {
        detailBlocks.push(detailsText);
      }
    }
  }

  return [
    assignedDates.filter(Boolean).join('\n'),
    agentNames.filter(Boolean).join('\n'),
    agentIds.filter(Boolean).join('\n'),
    assignmentStatuses.filter(Boolean).join('\n'),
    outcomes.join('\n'),
    detailBlocks.join('\n---\n'),
  ];
}

/**
 * Generate the branch-specific Recovery Register .xlsx workbook buffer
 * directly from the authenticated Admin's branch database (req.models).
 */
async function buildRecoveryRegisterExcel(models) {
  const { AdminCustomerLoan, AdminTaskAssignment, RecoverySession, Staff } = models || {};

  const assignments = await AdminTaskAssignment.find({})
    .select('_id loanRef staffId staffName employeeId weekNumber status createdAt')
    .sort({ createdAt: 1, _id: 1 })
    .lean();

  if (!assignments || assignments.length === 0) {
    return buildXlsxWorkbook({
      sheetName: 'Recovery Register',
      columns: buildRegisterColumns(),
      rows: [],
      freezeCols: 2,
      freezeRows: 1,
    });
  }

  const assignmentsByLoanId = new Map();
  const loanIds = [];
  const staffIdSet = new Set();
  const assignmentIds = [];

  for (const asg of assignments) {
    if (!asg.loanRef) continue;
    const loanKey = String(asg.loanRef);
    if (!assignmentsByLoanId.has(loanKey)) {
      assignmentsByLoanId.set(loanKey, []);
      loanIds.push(asg.loanRef);
    }
    assignmentsByLoanId.get(loanKey).push(asg);
    assignmentIds.push(asg._id);
    if (asg.staffId) staffIdSet.add(String(asg.staffId));
  }

  const [loans, staffDocs, sessions] = await Promise.all([
    AdminCustomerLoan.find({ _id: { $in: loanIds } })
      .select('_id name memberId')
      .sort({ memberId: 1, name: 1 })
      .lean(),
    Staff && staffIdSet.size > 0
      ? Staff.find({ _id: { $in: Array.from(staffIdSet) } })
          .select('_id name employeeId')
          .lean()
      : Promise.resolve([]),
    RecoverySession && assignmentIds.length > 0
      ? RecoverySession.find({
          adminAssignmentId: { $in: assignmentIds },
          status: 'COMPLETED',
        })
          .select(
            'sessionId adminAssignmentId status customerMet customerNames visitRemarks notMetReason rawRemarks nlpSummary nextFollowUpDate recoveryForm endTime updatedAt createdAt'
          )
          .sort({ endTime: 1, createdAt: 1, _id: 1 })
          .lean()
      : Promise.resolve([]),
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

  const rows = [];
  for (const loan of loans || []) {
    const loanAssignments = assignmentsByLoanId.get(String(loan._id)) || [];
    if (loanAssignments.length === 0) continue;

    const weekSlots = mapAssignmentsToWeeks(loanAssignments);
    const row = [String(loan.name || '').trim(), String(loan.memberId || '').trim()];

    for (let w = 1; w <= MAX_WEEKS; w += 1) {
      const weekCells = buildWeekCells(w, weekSlots.get(w), sessionsByAssignmentId, staffMap);
      row.push(...weekCells);
    }

    rows.push(row);
  }

  return buildXlsxWorkbook({
    sheetName: 'Recovery Register',
    columns: buildRegisterColumns(),
    rows,
    freezeCols: 2,
    freezeRows: 1,
  });
}

module.exports = {
  buildRecoveryRegisterExcel,
  buildRegisterColumns,
  formatAssignmentStatus,
  formatEntryRecoveryDetails,
};
