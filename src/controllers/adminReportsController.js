const {
  resolveReportPeriod,
  parseDateKey,
  getFollowUpWeekNumber,
} = require('../utils/adminReportsHelper');

function parseValidNonNegativeAmount(val) {
  if (val === null || val === undefined || String(val).trim() === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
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

    const { AdminTaskAssignment, RecoverySession } = req.models || {};
    if (!AdminTaskAssignment) {
      return res.status(503).json({
        success: false,
        message: 'Database service unavailable for this branch.',
      });
    }

    const assignmentAgg = await AdminTaskAssignment.aggregate([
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
        },
      },
    ]);

    const loanIdByAssignmentId = new Map();
    const assignedLoanIdSet = new Set();
    const assignmentIds = [];
    const loanObjectIds = [];

    for (const row of assignmentAgg) {
      if (!row || !row.loanRef) continue;
      const loanStr = String(row.loanRef);
      if (!assignedLoanIdSet.has(loanStr)) {
        assignedLoanIdSet.add(loanStr);
        loanObjectIds.push(row.loanRef);
      }
      if (row._id) {
        assignmentIds.push(row._id);
        loanIdByAssignmentId.set(String(row._id), loanStr);
      }
    }

    const customersAssigned = assignedLoanIdSet.size;
    const visitedLoanIdSet = new Set();
    let amountCollected = 0;

    if (RecoverySession && customersAssigned > 0) {
      const metSessions = await RecoverySession.aggregate([
        {
          $match: {
            status: 'COMPLETED',
            customerMet: true,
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
          },
        },
        {
          $project: {
            _id: 1,
            sessionId: 1,
            adminAssignmentId: 1,
            adminLoanRef: 1,
            amountPaid: '$recoveryForm.amountPaid',
            amountCollected: '$recoveryForm.amountCollected',
          },
        },
      ]);

      const seenSessionKeys = new Set();
      for (const sess of metSessions) {
        if (!sess) continue;
        const sessKey = sess.sessionId ? String(sess.sessionId) : String(sess._id || '');
        if (sessKey && seenSessionKeys.has(sessKey)) continue;
        if (sessKey) seenSessionKeys.add(sessKey);

        const resolvedLoanId = sess.adminAssignmentId
          ? loanIdByAssignmentId.get(String(sess.adminAssignmentId))
          : sess.adminLoanRef
            ? String(sess.adminLoanRef)
            : null;

        if (!resolvedLoanId || !assignedLoanIdSet.has(resolvedLoanId)) continue;
        visitedLoanIdSet.add(resolvedLoanId);

        const paid =
          sess.amountPaid !== undefined && sess.amountPaid !== null
            ? parseValidNonNegativeAmount(sess.amountPaid)
            : parseValidNonNegativeAmount(sess.amountCollected);
        if (paid !== null) {
          amountCollected += paid;
        }
      }
    }

    const customersVisited = visitedLoanIdSet.size;
    const customersNotVisited = Math.max(0, customersAssigned - customersVisited);
    const visitPercentage =
      customersAssigned === 0
        ? 0
        : Math.round((customersVisited / customersAssigned) * 1000) / 10;

    const weekCounts = [0, 0, 0, 0];
    if (RecoverySession) {
      const latestFollowUps = await RecoverySession.aggregate([
        {
          $match: {
            status: 'COMPLETED',
            adminLoanRef: { $ne: null },
          },
        },
        {
          $sort: { endTime: -1, updatedAt: -1, createdAt: -1 },
        },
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
      ]);

      for (const row of latestFollowUps) {
        const dateKey = pickFollowUpDateKey(row);
        if (!dateKey) continue;
        const weekNum = getFollowUpWeekNumber(dateKey, period.from, period.to);
        if (weekNum !== null) {
          weekCounts[weekNum - 1] += 1;
        }
      }
    }

    return res.status(200).json({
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
      followUps: [
        { week: 1, customers: weekCounts[0] },
        { week: 2, customers: weekCounts[1] },
        { week: 3, customers: weekCounts[2] },
        { week: 4, customers: weekCounts[3] },
      ],
    });
  } catch (err) {
    console.error('[adminReports] getAdminReports error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to load admin reports.',
    });
  }
};
