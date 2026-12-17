const mongoose = require('mongoose');
const { computeLoanOutstanding } = require('./loanOutstanding');

function isValidObjectId(val) {
  return Boolean(val && /^[0-9a-fA-F]{24}$/.test(String(val)) && mongoose.Types.ObjectId.isValid(String(val)));
}

/**
 * Resolve customer identifiers and metadata (location, personsToVisit)
 * within the branch-scoped models.
 */
async function resolveCustomerContext(models, customerId) {
  const { AdminCustomerLoan, Customer } = models || {};
  const raw = customerId !== undefined && customerId !== null ? String(customerId).trim() : '';

  const refIds = new Set();
  const objectIds = [];
  const loanIds = [];

  if (raw) {
    refIds.add(raw);
    if (isValidObjectId(raw)) {
      objectIds.push(new mongoose.Types.ObjectId(raw));
    }
  }

  let location = null;
  const personsToVisit = null;
  let adminLoan = null;

  if (AdminCustomerLoan && raw) {
    const loanQuery = isValidObjectId(raw)
      ? { $or: [{ _id: new mongoose.Types.ObjectId(raw) }, { memberId: raw }] }
      : { memberId: raw };
    const loan = await AdminCustomerLoan.findOne(loanQuery)
      .select('_id memberId location pendingEMI approxPendingFine')
      .lean();
    if (loan) {
      adminLoan = loan;
      loanIds.push(loan._id);
      if (loan.memberId) refIds.add(String(loan.memberId).trim());
      if (loan.location && String(loan.location).trim()) {
        location = String(loan.location).trim();
      }
    }
  }

  if (Customer && raw) {
    const custQuery = isValidObjectId(raw)
      ? { $or: [{ _id: new mongoose.Types.ObjectId(raw) }, { customerId: raw }] }
      : { customerId: raw };
    const cust = await Customer.findOne(custQuery).select('_id customerId location area').lean();
    if (cust) {
      objectIds.push(cust._id);
      if (cust.customerId) refIds.add(String(cust.customerId).trim());
      if (!location) {
        const custLoc = cust.location || cust.area || '';
        if (String(custLoc).trim()) location = String(custLoc).trim();
      }
    }
  }

  return {
    raw,
    refIdList: Array.from(refIds).filter(Boolean),
    objectIds,
    loanIds,
    adminLoan,
    location,
    personsToVisit,
  };
}

/**
 * Compute timesAssigned and timesMet for a customer using branch-scoped models.
 * @param {Object} models - req.models for the current branch
 * @param {string|ObjectId} customerId - customerRefId/memberId or ObjectId
 * @param {string} [excludeSessionId] - optional sessionId to exclude from timesMet
 * @returns {Promise<{ timesAssigned: number, timesMet: number }>}
 */
async function getVisitStats(models, customerId, excludeSessionId) {
  const details = await getCustomerVisitDetails(models, customerId, excludeSessionId);
  return {
    timesAssigned: details.timesAssigned,
    timesMet: details.timesMet,
  };
}

async function countDistinctSessions(RecoverySession, custOr, customerMet, excludeSessionId) {
  const sessionFilter = {
    status: 'COMPLETED',
    customerMet,
    $or: custOr,
  };
  if (excludeSessionId) {
    sessionFilter.sessionId = { $ne: String(excludeSessionId) };
  }

  if (typeof RecoverySession.distinct === 'function') {
    const distinctIds = await RecoverySession.distinct('sessionId', sessionFilter);
    return distinctIds.filter(Boolean).length;
  }
  const docs = await RecoverySession.find(sessionFilter).select('sessionId').lean();
  return new Set(docs.map((d) => d && d.sessionId).filter(Boolean)).size;
}

async function getCustomerVisitDetails(models, customerId, excludeSessionId) {
  if (!models) {
    return {
      timesAssigned: 0,
      timesMet: 0,
      timesNotVisited: 0,
      location: null,
      personsToVisit: null,
      outstandingAmount: null,
    };
  }

  const { RecoverySession, AdminTaskAssignment, Assignment } = models;
  const ctx = await resolveCustomerContext(models, customerId);

  if (!ctx.raw) {
    return {
      timesAssigned: 0,
      timesMet: 0,
      timesNotVisited: 0,
      location: null,
      personsToVisit: null,
      outstandingAmount: null,
    };
  }

  // 1. timesAssigned: count assignment records for this customer
  let timesAssigned = 0;
  if (AdminTaskAssignment) {
    const orClauses = [];
    if (ctx.loanIds.length > 0) orClauses.push({ loanRef: { $in: ctx.loanIds } });
    if (ctx.refIdList.length > 0) orClauses.push({ memberId: { $in: ctx.refIdList } });
    if (orClauses.length > 0) {
      timesAssigned = await AdminTaskAssignment.countDocuments(
        orClauses.length === 1 ? orClauses[0] : { $or: orClauses }
      );
    }
  }

  if (timesAssigned === 0 && Assignment && ctx.objectIds.length > 0) {
    timesAssigned = await Assignment.countDocuments({
      customerId: { $in: ctx.objectIds },
    });
  }

  // 2. timesMet & timesNotVisited: distinct sessionIds of COMPLETED sessions
  let timesMet = 0;
  let timesNotVisited = 0;
  if (RecoverySession) {
    const custOr = [];
    if (ctx.refIdList.length > 0) {
      custOr.push({ customerRefId: { $in: ctx.refIdList } });
      custOr.push({ customerId: { $in: ctx.refIdList } });
    }
    if (ctx.objectIds.length > 0) {
      custOr.push({ customerId: { $in: ctx.objectIds } });
    }
    if (ctx.loanIds.length > 0) {
      custOr.push({ adminLoanRef: { $in: ctx.loanIds } });
    }

    if (custOr.length > 0) {
      [timesMet, timesNotVisited] = await Promise.all([
        countDistinctSessions(RecoverySession, custOr, true, excludeSessionId),
        countDistinctSessions(RecoverySession, custOr, false, excludeSessionId),
      ]);
    }
  }

  let outstandingAmount = null;
  if (ctx.adminLoan) {
    const out = await computeLoanOutstanding(models, ctx.adminLoan, { excludeSessionId });
    outstandingAmount = out.outstandingAmount;
  }

  return {
    timesAssigned,
    timesMet,
    timesNotVisited,
    location: ctx.location,
    personsToVisit: ctx.personsToVisit,
    outstandingAmount,
  };
}

module.exports = {
  getVisitStats,
  getCustomerVisitDetails,
};
