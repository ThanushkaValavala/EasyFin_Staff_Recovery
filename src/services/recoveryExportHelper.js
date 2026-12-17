const { resolveNotPaidFollowUp } = require('../controllers/adminRecoveryTasksController');
const { getISTParts, formatShortDateKey, formatRs } = require('./formPdf');

const MAX_WEEKS = 4;

function isMissing(val) {
  return val === null || val === undefined || String(val).trim() === '';
}

function parseNonNegativeNum(val) {
  if (isMissing(val)) return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

function formatDateIST(val) {
  if (!val) return '';
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const formatted = formatShortDateKey(trimmed);
      return formatted === '-' ? '' : formatted;
    }
  }
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return '';
  return getISTParts(d).dateText;
}

function formatDateTimeIST(val) {
  if (!val) return '';
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const formatted = formatShortDateKey(trimmed);
      return formatted === '-' ? '' : formatted;
    }
  }
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return '';
  return getISTParts(d).dateTimeText;
}

function formatINRUnicode(amount) {
  const rs = formatRs(amount);
  return rs.replace(/^Rs\s*/, '\u20B9');
}

function orderAssignmentsChronologically(assignments) {
  return [...(assignments || [])].sort((a, b) => {
    const tA = a?.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tB = b?.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (tA !== tB) return tA - tB;
    return String(a?._id || '').localeCompare(String(b?._id || ''));
  });
}

/**
 * Map a loan's assignments into Week 1..4 using the existing chronological
 * legacy-week mapping logic. Each week slot holds an array of assignments
 * so multiple assignments or forms in the same week are never lost.
 */
function mapAssignmentsToWeeks(assignments) {
  const ordered = orderAssignmentsChronologically(assignments);
  const weekSlots = new Map();
  for (let w = 1; w <= MAX_WEEKS; w += 1) {
    weekSlots.set(w, []);
  }

  const unslotted = [];
  for (const asg of ordered) {
    const wn = Number(asg?.weekNumber);
    if (Number.isInteger(wn) && wn >= 1 && wn <= MAX_WEEKS) {
      weekSlots.get(wn).push(asg);
    } else {
      unslotted.push(asg);
    }
  }

  for (const asg of unslotted) {
    for (let w = 1; w <= MAX_WEEKS; w += 1) {
      if (weekSlots.get(w).length === 0) {
        weekSlots.get(w).push(asg);
        break;
      }
    }
  }

  return weekSlots;
}

function hasSubmittedFormObj(session) {
  return Boolean(
    session &&
      session.recoveryForm &&
      typeof session.recoveryForm === 'object' &&
      Object.keys(session.recoveryForm).length > 0
  );
}

function isSubmittedFeedbackSession(session) {
  if (!session || session.status !== 'COMPLETED') return false;
  if (hasSubmittedFormObj(session)) return true;
  if (session.customerMet === false) return true;
  if (session.customerMet === true) {
    return Boolean(
      (typeof session.visitRemarks === 'string' && session.visitRemarks.trim()) ||
        (typeof session.rawRemarks === 'string' && session.rawRemarks.trim())
    );
  }
  return false;
}

function dedupeSessions(sessions) {
  const seen = new Set();
  const out = [];
  for (const sess of sessions || []) {
    if (!sess) continue;
    const key = sess.sessionId ? `sid:${sess.sessionId}` : `id:${String(sess._id || '')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(sess);
  }
  return out;
}

function sortSessionsChronologically(sessions) {
  return [...(sessions || [])].sort((a, b) => {
    const tA = new Date(a?.recoveryForm?.submittedAt || a?.endTime || a?.createdAt || 0).getTime();
    const tB = new Date(b?.recoveryForm?.submittedAt || b?.endTime || b?.createdAt || 0).getTime();
    if (tA !== tB) return tA - tB;
    return String(a?._id || '').localeCompare(String(b?._id || ''));
  });
}

function resolveAgentInfo(assignment, staffMap) {
  const staffDoc = assignment?.staffId && staffMap ? staffMap.get(String(assignment.staffId)) : null;
  const agentName = String(assignment?.staffName || staffDoc?.name || '').trim();
  const employeeId = String(assignment?.employeeId || staffDoc?.employeeId || '').trim();
  return { agentName, employeeId };
}

function extractFeedbackEntry(weekNumber, assignment, session, staffMap) {
  const { agentName, employeeId } = resolveAgentInfo(assignment, staffMap);
  const rf = hasSubmittedFormObj(session) ? session.recoveryForm : {};

  let customerOutcome = null;
  if (session.customerMet === true) {
    customerOutcome = 'Customer Met';
  } else if (session.customerMet === false) {
    customerOutcome = 'Customer Not Met';
  }

  let paymentStatus = null;
  let amountPaid = null;
  let promisedAmount = null;
  let customerFollowUpDate = '';
  let followUpGiven = false;
  let agentFollowUpDate = '';

  if (session.customerMet === true) {
    paymentStatus = rf.paymentStatus || null;
    if (!isMissing(rf.amountPaid)) {
      amountPaid = parseNonNegativeNum(rf.amountPaid);
    } else if (!isMissing(rf.amountCollected)) {
      amountPaid = parseNonNegativeNum(rf.amountCollected);
    }

    if (paymentStatus === 'PARTIALLY_PAID') {
      promisedAmount = !isMissing(rf.promisedAmount) ? parseNonNegativeNum(rf.promisedAmount) : null;
      const rawDate = rf.promisedPaymentDate || rf.followUpDate || '';
      if (typeof rawDate === 'string' && rawDate.trim()) {
        customerFollowUpDate = rawDate.trim();
        followUpGiven = true;
      }
    } else if (paymentStatus === 'NOT_PAID') {
      const resolved = resolveNotPaidFollowUp(rf.followUpMentioned, rf.followUpDate);
      customerFollowUpDate = resolved.followUpDate || '';
      followUpGiven = resolved.followUpGiven;
    } else if (!paymentStatus) {
      promisedAmount = !isMissing(rf.promisedAmount) ? parseNonNegativeNum(rf.promisedAmount) : null;
      const rawLegacy = rf.followUpDate || rf.promisedPaymentDate || rf.nextVisitDate || '';
      if (typeof rawLegacy === 'string' && rawLegacy.trim()) {
        customerFollowUpDate = rawLegacy.trim();
        followUpGiven = true;
      }
    }
  } else if (session.customerMet === false) {
    const rawAgentDate = session.nextFollowUpDate || rf.nextVisitDate || '';
    if (typeof rawAgentDate === 'string' && rawAgentDate.trim()) {
      agentFollowUpDate = rawAgentDate.trim();
    }
  }

  const conversationRemarks =
    typeof rf.customerConversationRemarks === 'string' ? rf.customerConversationRemarks.trim() : '';
  const visitRemarks = typeof session.visitRemarks === 'string' ? session.visitRemarks.trim() : '';
  const notMetReason = typeof session.notMetReason === 'string' ? session.notMetReason.trim() : '';
  const rawTranscript = typeof session.rawRemarks === 'string' ? session.rawRemarks.trim() : '';
  const nlpSummary = typeof session.nlpSummary === 'string' ? session.nlpSummary.trim() : '';

  const customerNames = Array.isArray(session.customerNames)
    ? session.customerNames.map((n) => String(n || '').trim()).filter(Boolean)
    : [];

  return {
    weekNumber,
    sessionId: session.sessionId || String(session._id || ''),
    agentName,
    employeeId,
    assignmentDate: assignment?.createdAt || null,
    submissionDate: rf.submittedAt || session.endTime || session.updatedAt || session.createdAt || null,
    customerMet: session.customerMet,
    customerOutcome,
    paymentStatus,
    amountPaid,
    promisedAmount,
    customerFollowUpDate,
    followUpGiven,
    agentFollowUpDate,
    conversationRemarks,
    visitRemarks,
    notMetReason,
    rawTranscript,
    nlpSummary,
    customerNames,
    addressNotFound: typeof rf.addressNotFound === 'boolean' ? rf.addressNotFound : null,
    nextVisitDate: typeof rf.nextVisitDate === 'string' ? rf.nextVisitDate.trim() : '',
    timesAssigned: Number.isFinite(Number(rf.timesAssigned)) ? Number(rf.timesAssigned) : null,
    timesMet: Number.isFinite(Number(rf.timesMet)) ? Number(rf.timesMet) : null,
  };
}

module.exports = {
  MAX_WEEKS,
  isMissing,
  parseNonNegativeNum,
  formatDateIST,
  formatDateTimeIST,
  formatINRUnicode,
  orderAssignmentsChronologically,
  mapAssignmentsToWeeks,
  hasSubmittedFormObj,
  isSubmittedFeedbackSession,
  dedupeSessions,
  sortSessionsChronologically,
  resolveAgentInfo,
  extractFeedbackEntry,
};
