const jwt = require('jsonwebtoken');
const branchDb = require('../config/branchDb');
const { getPublicBaseUrl } = require('./formPdfController');
const { buildAdminReportPdf } = require('../services/adminReportPdf');
const {
  resolveReportPeriod,
  resolvePreviousPeriod,
  parseDateKey,
  getFollowUpWeekNumber,
  getIstDateKey,
  computeLoanDueAmount,
  buildTrendData,
} = require('../utils/adminReportsHelper');

function parseValidNonNegativeAmount(val) {
  if (val === null || val === undefined || String(val).trim() === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

function parseSessionPaidAmount(sess) {
  if (!sess) return null;
  return sess.amountPaid !== undefined && sess.amountPaid !== null
    ? parseValidNonNegativeAmount(sess.amountPaid)
    : parseValidNonNegativeAmount(sess.amountCollected);
}

function pickFollowUpDateKey(doc) {
  if (!doc) return null;
  const candidates = [
    doc.followUpDate,
    doc.nextFollowUpDate,
    doc.nextVisitDate,
  ];
  for (const raw of candidates) {
    const parsed = parseDateKey(raw);
    if (parsed) return parsed.dateKey;
  }
  return null;
}

function buildFollowUpsFromRows(latestFollowUps, period) {
  const weekCounts = [0, 0, 0, 0];
  for (const row of latestFollowUps || []) {
    const dateKey = pickFollowUpDateKey(row);
    if (!dateKey) continue;
    const weekNum = getFollowUpWeekNumber(dateKey, period.from, period.to);
    if (weekNum !== null) {
      weekCounts[weekNum - 1] += 1;
    }
  }
  return {
    followUps: [
      { week: 1, customers: weekCounts[0] },
      { week: 2, customers: weekCounts[1] },
      { week: 3, customers: weekCounts[2] },
      { week: 4, customers: weekCounts[3] },
    ],
    followUpsBooked: weekCounts[0] + weekCounts[1] + weekCounts[2] + weekCounts[3],
  };
}

function indexCohortAssignments(assignmentAgg) {
  const loanIdByAssignmentId = new Map();
  const assignedLoanIdSet = new Set();
  const assignmentIds = [];
  const loanObjectIds = [];
  const assignmentsByLoanId = new Map();
  const staffKeyByAssignmentId = new Map();
  const agentMap = new Map();

  for (const row of assignmentAgg || []) {
    if (!row || !row.loanRef) continue;
    const loanStr = String(row.loanRef);
    if (!assignedLoanIdSet.has(loanStr)) {
      assignedLoanIdSet.add(loanStr);
      loanObjectIds.push(row.loanRef);
    }
    const asgIdStr = row._id ? String(row._id) : '';
    const staffKey = row.staffId ? String(row.staffId) : '';
    if (row._id) {
      assignmentIds.push(row._id);
      loanIdByAssignmentId.set(asgIdStr, loanStr);
    }
    if (asgIdStr && staffKey) {
      staffKeyByAssignmentId.set(asgIdStr, staffKey);
      if (!assignmentsByLoanId.has(loanStr)) {
        assignmentsByLoanId.set(loanStr, []);
      }
      assignmentsByLoanId.get(loanStr).push({ assignmentIdStr: asgIdStr, staffKey });

      if (!agentMap.has(staffKey)) {
        agentMap.set(staffKey, {
          employeeId: row.employeeId || '',
          name: row.staffName || '',
          assigned: 0,
          assignmentIds: new Set(),
          visitedAssignmentIds: new Set(),
          amountCollected: 0,
        });
      }
      const entry = agentMap.get(staffKey);
      if (!entry.name && row.staffName) entry.name = row.staffName;
      if (!entry.employeeId && row.employeeId) entry.employeeId = row.employeeId;
      entry.assigned += 1;
      entry.assignmentIds.add(asgIdStr);
    }
  }

  return {
    loanIdByAssignmentId,
    assignedLoanIdSet,
    assignmentIds,
    loanObjectIds,
    assignmentsByLoanId,
    staffKeyByAssignmentId,
    agentMap,
  };
}

async function fetchCohortAssignments(AdminTaskAssignment, period) {
  return AdminTaskAssignment.aggregate([
    {
      $match: {
        createdAt: { $gte: period.startUtc, $lte: period.endUtc },
        loanRef: { $ne: null },
      },
    },
    {
      $project: {
        _id: 1,
        loanRef: 1,
        staffId: 1,
        staffName: 1,
        employeeId: 1,
      },
    },
  ]);
}

async function fetchCohortSessions(RecoverySession, assignmentIds, loanObjectIds, { metOnly = false } = {}) {
  if (!RecoverySession || loanObjectIds.length === 0) return [];
  const matchStage = {
    status: 'COMPLETED',
    $or: [
      { adminAssignmentId: { $in: assignmentIds } },
      {
        $and: [
          {
            $or: [
              { adminAssignmentId: null },
              { adminAssignmentId: { $exists: false } },
            ],
          },
          { adminLoanRef: { $in: loanObjectIds } },
        ],
      },
    ],
  };
  if (metOnly) {
    matchStage.customerMet = true;
  }

  return RecoverySession.aggregate([
    { $match: matchStage },
    { $sort: { endTime: -1, updatedAt: -1, createdAt: -1, _id: -1 } },
    {
      $project: {
        _id: 1,
        sessionId: 1,
        agentId: 1,
        staffId: 1,
        adminAssignmentId: 1,
        adminLoanRef: 1,
        customerMet: 1,
        endTime: 1,
        paymentStatus: '$recoveryForm.paymentStatus',
        amountPaid: '$recoveryForm.amountPaid',
        amountCollected: '$recoveryForm.amountCollected',
        promisedAmount: '$recoveryForm.promisedAmount',
        promisedPaymentDate: '$recoveryForm.promisedPaymentDate',
      },
    },
  ]);
}

async function buildAdminReportData({ models, period, now = new Date() }) {
  const { AdminTaskAssignment, RecoverySession, AdminCustomerLoan } = models || {};
  const prevPeriod = resolvePreviousPeriod(period);

  const [assignmentAgg, prevAssignmentAgg, latestFollowUps] = await Promise.all([
    fetchCohortAssignments(AdminTaskAssignment, period),
    prevPeriod ? fetchCohortAssignments(AdminTaskAssignment, prevPeriod) : Promise.resolve([]),
    RecoverySession
      ? RecoverySession.aggregate([
          {
            $match: {
              status: 'COMPLETED',
              adminLoanRef: { $ne: null },
            },
          },
          { $sort: { endTime: -1, updatedAt: -1, createdAt: -1 } },
          {
            $group: {
              _id: '$adminLoanRef',
              followUpDate: { $first: '$recoveryForm.followUpDate' },
              nextFollowUpDate: { $first: '$nextFollowUpDate' },
              nextVisitDate: { $first: '$recoveryForm.nextVisitDate' },
            },
          },
          {
            $match: {
              $or: [
                { followUpDate: { $type: 'string', $ne: '' } },
                { nextFollowUpDate: { $type: 'string', $ne: '' } },
                { nextVisitDate: { $type: 'string', $ne: '' } },
              ],
            },
          },
        ])
      : Promise.resolve([]),
  ]);

  const cohort = indexCohortAssignments(assignmentAgg);
  const prevCohort = indexCohortAssignments(prevAssignmentAgg);

  const [completedSessions, cohortLoans, prevMetSessions] = await Promise.all([
    fetchCohortSessions(RecoverySession, cohort.assignmentIds, cohort.loanObjectIds, { metOnly: false }),
    AdminCustomerLoan && cohort.loanObjectIds.length > 0
      ? AdminCustomerLoan.aggregate([
          { $match: { _id: { $in: cohort.loanObjectIds } } },
          { $project: { _id: 1, pendingEMI: 1, approxPendingFine: 1 } },
        ])
      : Promise.resolve([]),
    fetchCohortSessions(RecoverySession, prevCohort.assignmentIds, prevCohort.loanObjectIds, { metOnly: true }),
  ]);

  const customersAssigned = cohort.assignedLoanIdSet.size;
  const visitedLoanIdSet = new Set();
  const hasNotMetLoanIdSet = new Set();
  const latestMetByLoan = new Map();
  const latestCompletedByLoan = new Map();
  const metSessions = [];
  let amountCollected = 0;

  const seenSessionKeys = new Set();
  for (const sess of completedSessions) {
    if (!sess) continue;
    const sessKey = sess.sessionId ? String(sess.sessionId) : String(sess._id || '');
    if (sessKey && seenSessionKeys.has(sessKey)) continue;
    if (sessKey) seenSessionKeys.add(sessKey);

    const resolvedLoanId = sess.adminAssignmentId
      ? cohort.loanIdByAssignmentId.get(String(sess.adminAssignmentId))
      : sess.adminLoanRef
        ? String(sess.adminLoanRef)
        : null;

    if (!resolvedLoanId || !cohort.assignedLoanIdSet.has(resolvedLoanId)) continue;

    if (!latestCompletedByLoan.has(resolvedLoanId)) {
      latestCompletedByLoan.set(resolvedLoanId, sess);
    }

    if (sess.customerMet === true) {
      metSessions.push(sess);
      visitedLoanIdSet.add(resolvedLoanId);
      if (!latestMetByLoan.has(resolvedLoanId)) {
        latestMetByLoan.set(resolvedLoanId, sess);
      }
      const paid = parseSessionPaidAmount(sess);
      if (paid !== null) {
        amountCollected += paid;
      }

      // Attribute session to agent
      let targetAssignmentIdStr = null;
      let targetStaffKey = null;
      if (sess.adminAssignmentId && cohort.staffKeyByAssignmentId.has(String(sess.adminAssignmentId))) {
        targetAssignmentIdStr = String(sess.adminAssignmentId);
        targetStaffKey = cohort.staffKeyByAssignmentId.get(targetAssignmentIdStr);
      } else if (sess.adminLoanRef) {
        const loanAssignments = cohort.assignmentsByLoanId.get(String(sess.adminLoanRef)) || [];
        const sessStaffStr = sess.agentId
          ? String(sess.agentId)
          : sess.staffId
            ? String(sess.staffId)
            : '';
        const matched =
          loanAssignments.find((a) => a.staffKey === sessStaffStr) ||
          (loanAssignments.length === 1 ? loanAssignments[0] : null);
        if (matched) {
          targetAssignmentIdStr = matched.assignmentIdStr;
          targetStaffKey = matched.staffKey;
        }
      }

      if (targetStaffKey && cohort.agentMap.has(targetStaffKey)) {
        const agentEntry = cohort.agentMap.get(targetStaffKey);
        if (targetAssignmentIdStr && agentEntry.assignmentIds.has(targetAssignmentIdStr)) {
          agentEntry.visitedAssignmentIds.add(targetAssignmentIdStr);
        }
        if (paid !== null) {
          agentEntry.amountCollected += paid;
        }
      }
    } else if (sess.customerMet === false) {
      hasNotMetLoanIdSet.add(resolvedLoanId);
    }
  }

  const customersVisited = visitedLoanIdSet.size;
  const customersNotVisited = Math.max(0, customersAssigned - customersVisited);
  const visitPercentage =
    customersAssigned === 0
      ? 0
      : Math.round((customersVisited / customersAssigned) * 1000) / 10;

  // Collection metrics
  let totalDue = 0;
  for (const loan of cohortLoans) {
    totalDue += computeLoanDueAmount(loan);
  }
  const pendingAmount = Math.max(0, totalDue - amountCollected);
  const collectionRate =
    totalDue === 0 ? 0 : Math.round((amountCollected / totalDue) * 1000) / 10;
  const metVisits = metSessions.length;
  const avgPerVisit =
    metVisits === 0 ? 0 : Math.round((amountCollected / metVisits) * 100) / 100;

  // Outcomes (sum equals customersAssigned)
  const outcomes = {
    fullyPaid: 0,
    partiallyPaid: 0,
    moneyNotPaid: 0,
    olderForm: 0,
    notMet: 0,
    notVisitedYet: 0,
  };
  for (const loanId of cohort.assignedLoanIdSet) {
    if (latestMetByLoan.has(loanId)) {
      const ps = latestMetByLoan.get(loanId).paymentStatus;
      if (ps === 'FULLY_PAID') outcomes.fullyPaid += 1;
      else if (ps === 'PARTIALLY_PAID') outcomes.partiallyPaid += 1;
      else if (ps === 'NOT_PAID') outcomes.moneyNotPaid += 1;
      else outcomes.olderForm += 1;
    } else if (hasNotMetLoanIdSet.has(loanId)) {
      outcomes.notMet += 1;
    } else {
      outcomes.notVisitedYet += 1;
    }
  }

  // Follow-ups (current and previous)
  const { followUps, followUpsBooked } = buildFollowUpsFromRows(latestFollowUps, period);
  const prevFollowUpsData = prevPeriod
    ? buildFollowUpsFromRows(latestFollowUps, prevPeriod)
    : { followUpsBooked: 0 };

  // Previous period headline metrics
  const prevCustomersAssigned = prevCohort.assignedLoanIdSet.size;
  const prevVisitedSet = new Set();
  let prevAmountCollected = 0;
  const seenPrevKeys = new Set();
  for (const sess of prevMetSessions) {
    if (!sess) continue;
    const sessKey = sess.sessionId ? String(sess.sessionId) : String(sess._id || '');
    if (sessKey && seenPrevKeys.has(sessKey)) continue;
    if (sessKey) seenPrevKeys.add(sessKey);

    const resolvedLoanId = sess.adminAssignmentId
      ? prevCohort.loanIdByAssignmentId.get(String(sess.adminAssignmentId))
      : sess.adminLoanRef
        ? String(sess.adminLoanRef)
        : null;
    if (!resolvedLoanId || !prevCohort.assignedLoanIdSet.has(resolvedLoanId)) continue;
    prevVisitedSet.add(resolvedLoanId);
    const paid = parseSessionPaidAmount(sess);
    if (paid !== null) {
      prevAmountCollected += paid;
    }
  }
  const prevCustomersVisited = prevVisitedSet.size;
  const prevCustomersNotVisited = Math.max(0, prevCustomersAssigned - prevCustomersVisited);

  const previous = {
    from: prevPeriod ? prevPeriod.from : null,
    to: prevPeriod ? prevPeriod.to : null,
    customersAssigned: prevCustomersAssigned,
    customersVisited: prevCustomersVisited,
    customersNotVisited: prevCustomersNotVisited,
    amountCollected: prevAmountCollected,
    followUpsBooked: prevFollowUpsData.followUpsBooked,
  };

  const changes = {
    customersAssigned: customersAssigned - prevCustomersAssigned,
    customersVisited: customersVisited - prevCustomersVisited,
    customersNotVisited: customersNotVisited - prevCustomersNotVisited,
    followUpsBooked: followUpsBooked - prevFollowUpsData.followUpsBooked,
    amountCollectedPercent:
      prevAmountCollected === 0
        ? null
        : Math.round(((amountCollected - prevAmountCollected) / prevAmountCollected) * 1000) / 10,
  };

  // Trend
  const trend = buildTrendData(metSessions, period, parseSessionPaidAmount);

  // Top 5 Agents
  const agents = Array.from(cohort.agentMap.values())
    .map((entry) => {
      const visited = entry.visitedAssignmentIds.size;
      const visitRate =
        entry.assigned === 0 ? 0 : Math.round((visited / entry.assigned) * 1000) / 10;
      return {
        employeeId: entry.employeeId,
        name: entry.name,
        assigned: entry.assigned,
        visited,
        visitRate,
        amountCollected: entry.amountCollected,
      };
    })
    .sort(
      (a, b) =>
        b.amountCollected - a.amountCollected ||
        b.visitRate - a.visitRate ||
        b.visited - a.visited ||
        a.name.localeCompare(b.name)
    )
    .slice(0, 5);

  // Promised payments (from each cohort customer's LATEST completed session)
  const todayIstKey = getIstDateKey(now);
  const currentWeek = resolveReportPeriod({ range: 'week', now });
  const promised = {
    totalAmount: 0,
    totalCustomers: 0,
    thisWeekAmount: 0,
    thisWeekCustomers: 0,
  };
  for (const sess of latestCompletedByLoan.values()) {
    const promisedAmount = parseValidNonNegativeAmount(sess.promisedAmount);
    const parsedDate = parseDateKey(sess.promisedPaymentDate);
    if (
      promisedAmount !== null &&
      promisedAmount > 0 &&
      parsedDate &&
      todayIstKey &&
      parsedDate.dateKey >= todayIstKey
    ) {
      promised.totalAmount += promisedAmount;
      promised.totalCustomers += 1;
      if (
        currentWeek.ok &&
        parsedDate.dateKey >= currentWeek.from &&
        parsedDate.dateKey <= currentWeek.to
      ) {
        promised.thisWeekAmount += promisedAmount;
        promised.thisWeekCustomers += 1;
      }
    }
  }

  return {
    success: true,
    period: {
      range: period.range,
      from: period.from,
      to: period.to,
    },
    summary: {
      customersAssigned,
      customersVisited,
      customersNotVisited,
      amountCollected,
    },
    performance: {
      visited: customersVisited,
      notVisited: customersNotVisited,
      totalAssigned: customersAssigned,
      visitPercentage,
    },
    followUps,
    collection: {
      amountCollected,
      totalDue,
      pendingAmount,
      collectionRate,
      metVisits,
      avgPerVisit,
    },
    followUpsBooked,
    previous,
    changes,
    outcomes,
    trend,
    agents,
    promised,
  };
}

exports.buildAdminReportData = buildAdminReportData;

/**
 * GET /api/v1/admin/reports?range=today|week|month|custom&from=YYYY-MM-DD&to=YYYY-MM-DD
 * Branch is strictly derived from the verified admin token (req.models / req.branch).
 */
exports.getAdminReports = async (req, res) => {
  try {
    const period = resolveReportPeriod({
      range: req.query.range,
      from: req.query.from,
      to: req.query.to,
    });

    if (!period.ok) {
      return res.status(period.status).json({
        success: false,
        message: period.message,
      });
    }

    const { AdminTaskAssignment } = req.models || {};
    if (!AdminTaskAssignment) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
      });
    }

    const report = await buildAdminReportData({
      models: req.models,
      period,
    });

    return res.status(200).json(report);
  } catch (err) {
    console.error('[adminReports] getAdminReports error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to load admin reports.',
    });
  }
};

const REPORT_DOWNLOAD_TTL_SECONDS = 300;

/**
 * GET /api/v1/admin/reports/pdf-link?range=...&from=...&to=...
 * Returns a short-lived signed download URL scoped to the verified admin's branch.
 */
exports.createReportPdfLink = async (req, res) => {
  try {
    const period = resolveReportPeriod({
      range: req.query.range,
      from: req.query.from,
      to: req.query.to,
    });

    if (!period.ok) {
      return res.status(period.status).json({
        success: false,
        message: period.message,
      });
    }

    const { AdminTaskAssignment } = req.models || {};
    if (!AdminTaskAssignment) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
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
        purpose: 'report-download',
        branch: req.branch,
        admin: true,
        range: period.range,
        from: period.from,
        to: period.to,
      },
      secret,
      { expiresIn: REPORT_DOWNLOAD_TTL_SECONDS }
    );

    const url = `${getPublicBaseUrl()}/api/v1/reports/download?token=${encodeURIComponent(token)}`;
    return res.status(200).json({ success: true, url });
  } catch (err) {
    console.error('[adminReports] createReportPdfLink error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Could not generate report PDF link.',
    });
  }
};

/**
 * GET /api/v1/reports/download?token=...
 * Verifies the short-lived report-download JWT, builds the report strictly for
 * the token's branch, and streams the generated pdfkit PDF.
 */
exports.downloadReportPdf = async (req, res) => {
  try {
    const token = typeof req.query?.token === 'string' ? req.query.token.trim() : '';
    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired download link.',
      });
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      return res.status(500).json({
        success: false,
        message: 'Server configuration error.',
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, secret);
    } catch (_err) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired download link.',
      });
    }

    if (
      !decoded ||
      decoded.purpose !== 'report-download' ||
      decoded.admin !== true ||
      !decoded.branch ||
      !decoded.range
    ) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired download link.',
      });
    }

    const branch = decoded.branch;
    const models = branchDb.getModels(branch);
    if (!models) {
      return res.status(401).json({
        success: false,
        message: 'Invalid branch in download link.',
      });
    }

    if (!branchDb.isBranchDbConnected(branch)) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
      });
    }

    const period = resolveReportPeriod({
      range: decoded.range,
      from: decoded.from,
      to: decoded.to,
    });
    if (!period.ok) {
      return res.status(401).json({
        success: false,
        message: 'Invalid period in download link.',
      });
    }

    const report = await buildAdminReportData({ models, period });
    const pdfBuffer = await buildAdminReportPdf(report, branch);
    const safeFrom = String(period.from || '').replace(/[^0-9-]/g, '');
    const safeTo = String(period.to || '').replace(/[^0-9-]/g, '');
    const filename = `EasyFin_Report_${safeFrom}_${safeTo}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(pdfBuffer);
  } catch (err) {
    console.error('[adminReports] downloadReportPdf error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Could not generate report PDF.',
    });
  }
};
