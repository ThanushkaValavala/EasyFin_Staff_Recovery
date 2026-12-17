const mongoose = require('mongoose');

function isMissingValue(val) {
  return val === null || val === undefined || String(val).trim() === '';
}

function isValidObjectId(val) {
  return Boolean(
    val &&
      /^[0-9a-fA-F]{24}$/.test(String(val)) &&
      mongoose.Types.ObjectId.isValid(String(val))
  );
}

function parseNonNegativeAmount(val) {
  if (isMissingValue(val)) return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

/**
 * pendingBase = pendingEMI + approxPendingFine of the admin loan
 * (missing or non-numeric parts count as 0; same rule as computeTotalEmiAmount).
 */
function computePendingBase(loan) {
  if (!loan) return 0;
  const pendingEMI = loan.pendingEMI;
  const approxPendingFine = loan.approxPendingFine;
  const emiNum = Number(pendingEMI);
  const fineNum = Number(approxPendingFine);
  const safeEmi = !isMissingValue(pendingEMI) && Number.isFinite(emiNum) ? emiNum : 0;
  const safeFine =
    !isMissingValue(approxPendingFine) && Number.isFinite(fineNum) ? fineNum : 0;
  return safeEmi + safeFine;
}

/**
 * Compute pendingBase, amountPaid (previous payments across all branch agents),
 * and outstandingAmount = max(0, pendingBase - amountPaid) for an AdminCustomerLoan.
 *
 * @param {Object} models - branch-scoped req.models
 * @param {Object} loan - AdminCustomerLoan document (must have _id)
 * @param {Object} [options]
 * @param {string} [options.excludeSessionId] - sessionId to exclude (e.g. session being filled)
 * @returns {Promise<{ pendingBase: number, amountPaid: number, outstandingAmount: number }>}
 */
async function computeLoanOutstanding(models, loan, { excludeSessionId } = {}) {
  if (!loan || !loan._id) {
    return { pendingBase: 0, amountPaid: 0, outstandingAmount: 0 };
  }

  const pendingBase = computePendingBase(loan);
  let amountPaid = 0;

  const { RecoverySession, AdminTaskAssignment } = models || {};
  if (RecoverySession) {
    let assignmentIds = [];
    if (AdminTaskAssignment) {
      const asgs = await AdminTaskAssignment.find({ loanRef: loan._id })
        .select('_id')
        .lean();
      assignmentIds = asgs.map((a) => a._id).filter(Boolean);
    }

    const orClauses = [{ adminLoanRef: loan._id }];
    if (assignmentIds.length > 0) {
      orClauses.push({ adminAssignmentId: { $in: assignmentIds } });
    }

    const filter = {
      status: 'COMPLETED',
      customerMet: true,
      $or: orClauses,
    };

    const excludeStr =
      excludeSessionId !== undefined && excludeSessionId !== null
        ? String(excludeSessionId).trim()
        : '';
    if (excludeStr) {
      filter.sessionId = { $ne: excludeStr };
      if (isValidObjectId(excludeStr)) {
        filter._id = { $ne: new mongoose.Types.ObjectId(excludeStr) };
      }
    }

    const sessions = await RecoverySession.find(filter)
      .select('sessionId recoveryForm.amountPaid recoveryForm.amountCollected')
      .lean();

    const seenSessionIds = new Set();
    for (const sess of sessions || []) {
      if (!sess) continue;
      const sid = sess.sessionId ? String(sess.sessionId) : String(sess._id || '');
      if (sid && seenSessionIds.has(sid)) continue;
      if (sid) seenSessionIds.add(sid);

      const rf = sess.recoveryForm;
      if (!rf || typeof rf !== 'object') continue;
      const paidVal = !isMissingValue(rf.amountPaid)
        ? parseNonNegativeAmount(rf.amountPaid)
        : parseNonNegativeAmount(rf.amountCollected);
      if (paidVal !== null) {
        amountPaid += paidVal;
      }
    }
  }

  const outstandingAmount = Math.max(0, pendingBase - amountPaid);
  return { pendingBase, amountPaid, outstandingAmount };
}

module.exports = {
  computePendingBase,
  computeLoanOutstanding,
};
