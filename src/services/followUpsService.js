const mongoose = require('mongoose');
const {
  parseDateKey,
  getIstDateKey,
  shiftDateKey,
} = require('../utils/adminReportsHelper');
const {
  computeWeeklyAssignmentState,
  isLoanClosed,
  MSG_LOAN_CLOSED,
} = require('../controllers/adminAssignTasksController');

const DAY_MS = 24 * 60 * 60 * 1000;
const VALID_ADMIN_FILTERS = new Set(['all', 'overdue', 'today', 'week']);

function isValidObjectId(id) {
  return Boolean(
    id &&
    /^[0-9a-fA-F]{24}$/.test(String(id)) &&
    mongoose.Types.ObjectId.isValid(String(id))
  );
}

function getIstWeekContext(now = new Date()) {
  const today = getIstDateKey(now);
  const parsedToday = parseDateKey(today);
  const dayOfWeek = new Date(parsedToday.utcDayMs).getUTCDay(); // 0=Sun..6=Sat
  const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
  const weekSunday = shiftDateKey(today, daysUntilSunday);
  return {
    today,
    todayUtcDayMs: parsedToday.utcDayMs,
    weekSunday,
  };
}

function extractFollowUpFromSession(session) {
  if (!session || typeof session !== 'object') return null;

  let rawDate = null;
  let type = null;
  let promisedAmount;

  if (session.customerMet === false) {
    rawDate = session.nextFollowUpDate;
    type = 'revisit';
  } else if (session.customerMet === true) {
    const form = session.recoveryForm || {};
    if (form.paymentStatus === 'PARTIALLY_PAID') {
      rawDate = form.promisedPaymentDate;
      type = 'promised';
      const hasPromisedAmt =
        form.promisedAmount !== null &&
        form.promisedAmount !== undefined &&
        form.promisedAmount !== '';
      const amt = hasPromisedAmt ? Number(form.promisedAmount) : NaN;
      promisedAmount = Number.isFinite(amt) ? amt : null;
    } else if (form.paymentStatus === 'NOT_PAID' && form.followUpMentioned === true) {
      rawDate = form.followUpDate;
      type = 'mentioned';
    } else if (!form.paymentStatus) {
      rawDate = form.nextVisitDate;
      type = 'revisit';
    } else {
      return null;
    }
  } else {
    return null;
  }

  const parsed = parseDateKey(rawDate);
  if (!parsed) return null;

  const result = {
    followUpDate: parsed.dateKey,
    utcDayMs: parsed.utcDayMs,
    type,
  };
  if (type === 'promised') {
    result.promisedAmount = promisedAmount;
  }
  return result;
}

function classifyFollowUpDate(followUpDate, weekContext) {
  const parsed = parseDateKey(followUpDate);
  if (!parsed) return null;

  const daysFromToday = Math.round((parsed.utcDayMs - weekContext.todayUtcDayMs) / DAY_MS);
  const isOverdue = followUpDate < weekContext.today;
  const isDueToday = followUpDate === weekContext.today;
  const isThisWeek = followUpDate >= weekContext.today && followUpDate <= weekContext.weekSunday;
  const isUpcoming = followUpDate > weekContext.today;

  return {
    daysFromToday,
    isOverdue,
    isDueToday,
    isThisWeek,
    isUpcoming,
  };
}

function getSessionSortTimestamp(session) {
  const raw = session?.endTime || session?.updatedAt || session?.createdAt;
  if (!raw) return 0;
  const ms = new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function isLaterSession(candidate, current) {
  const candTs = getSessionSortTimestamp(candidate);
  const currTs = getSessionSortTimestamp(current);
  if (candTs !== currTs) return candTs > currTs;
  return String(candidate._id || '') > String(current._id || '');
}

function getSessionAgentId(session) {
  const raw = session?.agentId || session?.staffId;
  return raw ? String(raw) : '';
}

function sessionMatchesAgent(session, agentId) {
  if (!session || !agentId) return false;
  const target = String(agentId);
  const aId = session.agentId ? String(session.agentId) : '';
  const sId = session.staffId ? String(session.staffId) : '';
  return aId === target || sId === target;
}

function buildAdminAssignState(assignments, loan = null) {
  if (isLoanClosed(loan)) {
    return {
      canAssign: false,
      nextWeek: null,
      blockedReason: MSG_LOAN_CLOSED,
    };
  }
  const state = computeWeeklyAssignmentState(assignments || []);
  if (state.canAssign) {
    return {
      canAssign: true,
      nextWeek: state.nextWeek,
      blockedReason: null,
    };
  }
  if (state.timesAssigned >= 4) {
    return {
      canAssign: false,
      nextWeek: null,
      blockedReason: 'All four weekly assignments are done',
    };
  }
  const unfinished = Array.isArray(state.weeks)
    ? state.weeks.find((w) => w.state === 'assigned' && w.assignmentStatus !== 'Completed')
    : null;
  const blockedReason = unfinished
    ? `Week ${unfinished.week} recovery is ${unfinished.assignmentStatus}`
    : state.blockedReason;
  return {
    canAssign: false,
    nextWeek: null,
    blockedReason,
  };
}

async function resolveLatestCompletedSessionsByLoan(models) {
  const { RecoverySession, AdminTaskAssignment } = models;

  const sessions = await RecoverySession.find({
    status: 'COMPLETED',
    $or: [
      { adminLoanRef: { $exists: true, $ne: null } },
      { adminAssignmentId: { $exists: true, $ne: null } },
    ],
  })
    .select(
      '_id agentId staffId adminLoanRef adminAssignmentId customerMet endTime updatedAt createdAt nextFollowUpDate ' +
      'recoveryForm.paymentStatus recoveryForm.promisedPaymentDate recoveryForm.promisedAmount ' +
      'recoveryForm.followUpMentioned recoveryForm.followUpDate recoveryForm.nextVisitDate'
    )
    .lean();

  if (!sessions.length) {
    return { latestByLoanId: new Map(), sessionAssignmentById: new Map() };
  }

  const assignmentIds = [];
  const seenAssignmentIds = new Set();
  for (const s of sessions) {
    if (s.adminAssignmentId) {
      const idStr = String(s.adminAssignmentId);
      if (!seenAssignmentIds.has(idStr)) {
        seenAssignmentIds.add(idStr);
        assignmentIds.push(s.adminAssignmentId);
      }
    }
  }

  const sessionAssignmentById = new Map();
  if (assignmentIds.length) {
    const assignments = await AdminTaskAssignment.find({ _id: { $in: assignmentIds } })
      .select('_id loanRef weekNumber staffId staffName employeeId status')
      .lean();
    for (const a of assignments) {
      sessionAssignmentById.set(String(a._id), a);
    }
  }

  const latestByLoanId = new Map();
  for (const s of sessions) {
    const asg = s.adminAssignmentId ? sessionAssignmentById.get(String(s.adminAssignmentId)) : null;
    const loanRef = s.adminLoanRef || asg?.loanRef;
    if (!loanRef) continue;
    const loanIdStr = String(loanRef);
    const existing = latestByLoanId.get(loanIdStr);
    if (!existing || isLaterSession(s, existing)) {
      latestByLoanId.set(loanIdStr, s);
    }
  }

  return { latestByLoanId, sessionAssignmentById };
}

function compareFollowUpItems(a, b) {
  if (a.followUpDate !== b.followUpDate) {
    return a.followUpDate < b.followUpDate ? -1 : 1;
  }
  const nameCmp = String(a.customerName || '').localeCompare(String(b.customerName || ''));
  if (nameCmp !== 0) return nameCmp;
  return String(a.loanId).localeCompare(String(b.loanId));
}

async function getAdminFollowUps(models, { filter = 'all', agentId = null, summaryOnly = false, now = new Date() } = {}) {
  const weekContext = getIstWeekContext(now);
  const { AdminCustomerLoan, AdminTaskAssignment, Staff } = models;
  const { latestByLoanId, sessionAssignmentById } = await resolveLatestCompletedSessionsByLoan(models);

  const counts = {
    overdue: 0,
    dueToday: 0,
    thisWeek: 0,
    upcoming: 0,
    total: 0,
  };

  if (!latestByLoanId.size) {
    if (summaryOnly) return { today: weekContext.today, counts };
    return { today: weekContext.today, counts, agents: [], items: [] };
  }

  const candidateLoanIds = Array.from(latestByLoanId.keys());
  const loans = await AdminCustomerLoan.find({ _id: { $in: candidateLoanIds } })
    .select('_id name memberId loanStatus')
    .lean();
  const loanById = new Map(loans.map((l) => [String(l._id), l]));

  const validEntries = [];
  for (const [loanIdStr, session] of latestByLoanId.entries()) {
    const loan = loanById.get(loanIdStr);
    if (!loan) continue;
    const extracted = extractFollowUpFromSession(session);
    if (!extracted) continue;
    const bucket = classifyFollowUpDate(extracted.followUpDate, weekContext);
    if (!bucket) continue;

    if (bucket.isOverdue) counts.overdue += 1;
    if (bucket.isDueToday) counts.dueToday += 1;
    if (bucket.isThisWeek) counts.thisWeek += 1;
    if (bucket.isUpcoming) counts.upcoming += 1;
    counts.total += 1;

    validEntries.push({ loanIdStr, loan, session, extracted, bucket });
  }

  if (summaryOnly) {
    return { today: weekContext.today, counts };
  }

  if (!validEntries.length) {
    return { today: weekContext.today, counts, agents: [], items: [] };
  }

  const validLoanIds = validEntries.map((e) => e.loan._id);
  const agentObjectIds = [];
  const seenAgentIds = new Set();
  for (const e of validEntries) {
    const aid = getSessionAgentId(e.session);
    if (aid && isValidObjectId(aid) && !seenAgentIds.has(aid)) {
      seenAgentIds.add(aid);
      agentObjectIds.push(new mongoose.Types.ObjectId(aid));
    }
  }

  const [allAssignments, staffDocs] = await Promise.all([
    AdminTaskAssignment.find({ loanRef: { $in: validLoanIds } })
      .select('_id loanRef weekNumber status createdAt staffName employeeId metSessionIds')
      .lean(),
    agentObjectIds.length
      ? Staff.find({ _id: { $in: agentObjectIds } }).select('_id name employeeId').lean()
      : [],
  ]);

  const assignmentsByLoanId = new Map();
  for (const a of allAssignments) {
    const key = String(a.loanRef);
    if (!assignmentsByLoanId.has(key)) assignmentsByLoanId.set(key, []);
    assignmentsByLoanId.get(key).push(a);
  }

  const staffById = new Map(staffDocs.map((s) => [String(s._id), s]));
  const agentsMap = new Map();
  const items = [];

  for (const entry of validEntries) {
    const { loanIdStr, loan, session, extracted, bucket } = entry;
    const asg = session.adminAssignmentId
      ? sessionAssignmentById.get(String(session.adminAssignmentId))
      : null;

    const sAgentId = getSessionAgentId(session);
    const staffDoc = sAgentId ? staffById.get(sAgentId) : null;
    const agentInfo = {
      staffId: sAgentId || null,
      name: staffDoc?.name || asg?.staffName || '',
      employeeId: staffDoc?.employeeId || asg?.employeeId || '',
    };

    if (agentInfo.staffId && !agentsMap.has(agentInfo.staffId)) {
      agentsMap.set(agentInfo.staffId, agentInfo);
    }

    if (agentId && agentInfo.staffId !== String(agentId)) {
      continue;
    }

    if (filter === 'overdue' && !bucket.isOverdue) continue;
    if (filter === 'today' && !bucket.isDueToday) continue;
    if (filter === 'week' && !bucket.isThisWeek) continue;

    const loanAssignments = assignmentsByLoanId.get(loanIdStr) || [];
    const assign = buildAdminAssignState(loanAssignments, loan);

    const item = {
      loanId: String(loan._id),
      memberId: loan.memberId || '',
      customerName: loan.name || '',
      weekNumber: asg?.weekNumber != null ? Number(asg.weekNumber) : null,
      followUpDate: extracted.followUpDate,
      daysFromToday: bucket.daysFromToday,
      type: extracted.type,
      agent: agentInfo,
      assign,
    };
    if (extracted.type === 'promised') {
      item.promisedAmount = extracted.promisedAmount;
    }
    items.push(item);
  }

  items.sort(compareFollowUpItems);
  const agents = Array.from(agentsMap.values()).sort((a, b) =>
    String(a.name || '').localeCompare(String(b.name || ''))
  );

  return {
    today: weekContext.today,
    counts,
    agents,
    items,
  };
}

async function getStaffFollowUps(models, staffId, { summaryOnly = false, now = new Date() } = {}) {
  const weekContext = getIstWeekContext(now);
  const { AdminCustomerLoan } = models;
  const { latestByLoanId, sessionAssignmentById } = await resolveLatestCompletedSessionsByLoan(models);

  const counts = {
    overdue: 0,
    dueToday: 0,
    thisWeek: 0,
    upcoming: 0,
    total: 0,
  };

  if (!latestByLoanId.size) {
    if (summaryOnly) return { today: weekContext.today, counts };
    return { today: weekContext.today, counts, items: [] };
  }

  const agentEntries = [];
  const candidateLoanIds = [];
  for (const [loanIdStr, session] of latestByLoanId.entries()) {
    if (!sessionMatchesAgent(session, staffId)) continue;
    agentEntries.push({ loanIdStr, session });
    candidateLoanIds.push(loanIdStr);
  }

  if (!candidateLoanIds.length) {
    if (summaryOnly) return { today: weekContext.today, counts };
    return { today: weekContext.today, counts, items: [] };
  }

  const loans = await AdminCustomerLoan.find({ _id: { $in: candidateLoanIds } })
    .select('_id name memberId mobileNo')
    .lean();
  const loanById = new Map(loans.map((l) => [String(l._id), l]));

  const items = [];
  for (const { loanIdStr, session } of agentEntries) {
    const loan = loanById.get(loanIdStr);
    if (!loan) continue;
    const extracted = extractFollowUpFromSession(session);
    if (!extracted) continue;
    const bucket = classifyFollowUpDate(extracted.followUpDate, weekContext);
    if (!bucket) continue;

    if (bucket.isOverdue) counts.overdue += 1;
    if (bucket.isDueToday) counts.dueToday += 1;
    if (bucket.isThisWeek) counts.thisWeek += 1;
    if (bucket.isUpcoming) counts.upcoming += 1;
    counts.total += 1;

    if (!summaryOnly) {
      const asg = session.adminAssignmentId
        ? sessionAssignmentById.get(String(session.adminAssignmentId))
        : null;
      const item = {
        assignmentId: session.adminAssignmentId ? String(session.adminAssignmentId) : null,
        loanId: String(loan._id),
        memberId: loan.memberId || '',
        customerName: loan.name || '',
        mobileNo: loan.mobileNo || '',
        weekNumber: asg?.weekNumber != null ? Number(asg.weekNumber) : null,
        followUpDate: extracted.followUpDate,
        daysFromToday: bucket.daysFromToday,
        type: extracted.type,
      };
      if (extracted.type === 'promised') {
        item.promisedAmount = extracted.promisedAmount;
      }
      items.push(item);
    }
  }

  if (summaryOnly) {
    return { today: weekContext.today, counts };
  }

  items.sort(compareFollowUpItems);
  return {
    today: weekContext.today,
    counts,
    items,
  };
}

module.exports = {
  VALID_ADMIN_FILTERS,
  isValidObjectId,
  getIstWeekContext,
  extractFollowUpFromSession,
  classifyFollowUpDate,
  getSessionSortTimestamp,
  isLaterSession,
  sessionMatchesAgent,
  buildAdminAssignState,
  getAdminFollowUps,
  getStaffFollowUps,
};
