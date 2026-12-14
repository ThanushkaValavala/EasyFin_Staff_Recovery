/**
 * Pure helper functions for the Recovery Form, DateCalendar, CompleteScreen
 * enabled state, formatting, and Profile reminder selection.
 *
 * Kept free of React Native / Expo imports so it can be imported directly
 * in plain Node tests as well as mobile components.
 */

const MONTH_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const MONTH_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export const INITIAL_RECOVERY_FORM_DRAFT = {
  didPay: null,
  paymentType: null,
  amountPaid: '',
  promisedPaymentDate: '',
  promisedAmount: '',
  followUpMentioned: null,
  followUpDate: '',
};

export function formatPaymentStatus(status) {
  if (status === 'FULLY_PAID') return 'Fully Paid';
  if (status === 'PARTIALLY_PAID') return 'Partially Paid';
  if (status === 'NOT_PAID') return 'Not Paid';
  return '';
}

export function isNewRecoveryForm(form) {
  return Boolean(
    form &&
      typeof form === 'object' &&
      (form.paymentStatus === 'FULLY_PAID' ||
        form.paymentStatus === 'PARTIALLY_PAID' ||
        form.paymentStatus === 'NOT_PAID')
  );
}

export function isSubmittedRecoveryFormValid(form) {
  if (!form || typeof form !== 'object') return false;
  if (isNewRecoveryForm(form)) {
    if (form.paymentStatus === 'FULLY_PAID') {
      return Number.isFinite(Number(form.amountPaid)) && Number(form.amountPaid) > 0;
    }
    if (form.paymentStatus === 'PARTIALLY_PAID') {
      return (
        Number.isFinite(Number(form.amountPaid)) &&
        Number(form.amountPaid) > 0 &&
        isValidDateKey(form.promisedPaymentDate) &&
        Number.isFinite(Number(form.promisedAmount)) &&
        Number(form.promisedAmount) > 0
      );
    }
    if (form.paymentStatus === 'NOT_PAID') {
      if (form.followUpMentioned === true) {
        return isValidDateKey(form.followUpDate);
      }
      return form.followUpMentioned === false;
    }
  }
  return isValidDateKey(form.nextVisitDate);
}

export function summarizeRecoveryForm(form) {
  if (!form || typeof form !== 'object') return '';
  if (isNewRecoveryForm(form)) {
    const parts = [formatPaymentStatus(form.paymentStatus)];
    if (form.paymentStatus === 'FULLY_PAID') {
      if (form.amountPaid != null) parts.push(`Amount paid: ${formatRs(form.amountPaid)}`);
    } else if (form.paymentStatus === 'PARTIALLY_PAID') {
      if (form.amountPaid != null) parts.push(`Amount paid: ${formatRs(form.amountPaid)}`);
      if (form.promisedAmount != null) parts.push(`Promised: ${formatRs(form.promisedAmount)}`);
      if (form.promisedPaymentDate) {
        const d = formatShortDate(form.promisedPaymentDate);
        if (d) parts.push(`Promised date: ${d}`);
      }
    } else if (form.paymentStatus === 'NOT_PAID') {
      parts.push(`Follow-up: ${form.followUpMentioned ? 'Yes' : 'No'}`);
      if (form.followUpMentioned && form.followUpDate) {
        const d = formatShortDate(form.followUpDate);
        if (d) parts.push(`Follow-up date: ${d}`);
      }
    }
    return parts.filter(Boolean).join(' · ');
  }
  return `Collected: ${formatRs(form.amountCollected)} · Next visit: ${formatShortDate(form.nextVisitDate)} · Promised: ${formatRs(form.promisedAmount)} · Address not found: ${form.addressNotFound ? 'Yes' : 'No'}`;
}

export function buildRecoveryFormDisplayRows(session, { includeRemarks = true } = {}) {
  const form = session?.recoveryForm;
  if (!form || typeof form !== 'object') return [];
  const rows = [];

  if (isNewRecoveryForm(form)) {
    if (includeRemarks) {
      const remarksVal =
        typeof form.customerConversationRemarks === 'string' && form.customerConversationRemarks.trim()
          ? form.customerConversationRemarks.trim()
          : '';
      if (remarksVal) {
        rows.push({ key: 'remarks', label: 'Remarks', value: remarksVal, multiline: true });
      }
    }
    rows.push({
      key: 'paymentStatus',
      label: 'Payment status',
      value: formatPaymentStatus(form.paymentStatus),
    });
    if (
      (form.paymentStatus === 'FULLY_PAID' || form.paymentStatus === 'PARTIALLY_PAID') &&
      form.amountPaid != null &&
      Number.isFinite(Number(form.amountPaid))
    ) {
      rows.push({
        key: 'amountPaid',
        label: 'Amount paid',
        value: formatRs(form.amountPaid),
      });
    }
    if (form.paymentStatus === 'PARTIALLY_PAID') {
      const promDate = formatShortDate(form.promisedPaymentDate);
      if (promDate) {
        rows.push({
          key: 'promisedPaymentDate',
          label: 'Promised payment date',
          value: promDate,
        });
      }
      if (form.promisedAmount != null && Number.isFinite(Number(form.promisedAmount))) {
        rows.push({
          key: 'promisedAmount',
          label: 'Promised amount',
          value: formatRs(form.promisedAmount),
        });
      }
    }
    if (form.paymentStatus === 'NOT_PAID' && typeof form.followUpMentioned === 'boolean') {
      rows.push({
        key: 'followUpMentioned',
        label: 'Follow-up mentioned',
        value: form.followUpMentioned ? 'Yes' : 'No',
      });
      if (form.followUpMentioned === true) {
        const fupDate = formatShortDate(form.followUpDate);
        if (fupDate) {
          rows.push({
            key: 'followUpDate',
            label: 'Follow-up date',
            value: fupDate,
          });
        }
      }
    }
    const timesAssigned =
      session?.timesAssigned != null
        ? session.timesAssigned
        : form.timesAssigned != null
        ? form.timesAssigned
        : null;
    if (timesAssigned != null) {
      rows.push({
        key: 'timesAssigned',
        label: 'Number of times assigned',
        value: String(timesAssigned),
      });
    }
    const timesMet =
      session?.timesMet != null
        ? session.timesMet
        : form.timesMet != null
        ? form.timesMet
        : null;
    if (timesMet != null) {
      rows.push({
        key: 'timesMet',
        label: 'Number of times customer met',
        value: String(timesMet),
      });
    }
    return rows;
  }

  return rows;
}

// ── Date helpers (YYYY-MM-DD, no timezone shifts) ────────────────────────────

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function toDateKey(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function isValidDateKey(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [yStr, mStr, dStr] = str.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  const d = parseInt(dStr, 10);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Returns today's "YYYY-MM-DD" in Indian Standard Time (Asia/Kolkata, UTC+05:30).
 */
export function getTodayISTKey(now = new Date()) {
  const dt = now instanceof Date ? now : new Date(now);
  const istMs = dt.getTime() + 330 * 60 * 1000;
  const ist = new Date(istMs);
  return toDateKey(ist.getUTCFullYear(), ist.getUTCMonth() + 1, ist.getUTCDate());
}

/**
 * Formats "YYYY-MM-DD" as "28 Nov 2026".
 */
export function formatShortDate(dateKey) {
  if (!isValidDateKey(dateKey)) return '';
  const [yStr, mStr, dStr] = dateKey.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  const d = parseInt(dStr, 10);
  return `${d} ${MONTH_SHORT[m - 1]} ${y}`;
}

/**
 * Formats "YYYY-MM-DD" as "28 November 2026".
 */
export function formatLongDate(dateKey) {
  if (!isValidDateKey(dateKey)) return '';
  const [yStr, mStr, dStr] = dateKey.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  const d = parseInt(dStr, 10);
  return `${d} ${MONTH_LONG[m - 1]} ${y}`;
}

/**
 * Formats a non-negative number in Indian grouping with "Rs " prefix,
 * e.g. 500 -> "Rs 500", 2000 -> "Rs 2,000", 1500.5 -> "Rs 1,500.50".
 */
export function formatRs(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return 'Rs 0';
  const hasDecimals = Math.abs(num - Math.round(num)) > 1e-6;
  const fixed = hasDecimals ? num.toFixed(2) : String(Math.round(num));
  const [intPart, decPart] = fixed.split('.');

  let grouped = intPart;
  if (intPart.length > 3) {
    const last3 = intPart.slice(-3);
    const rest = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    grouped = `${rest},${last3}`;
  }
  return decPart ? `Rs ${grouped}.${decPart}` : `Rs ${grouped}`;
}

// ── Calendar pure functions (month is 1..12) ─────────────────────────────────

export function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function getDaysInMonth(year, month) {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if ([4, 6, 9, 11].includes(month)) return 30;
  return 31;
}

/**
 * Returns 0 (Sunday) .. 6 (Saturday) for the 1st of the given year & 1-based month.
 */
export function getFirstWeekdayOfMonth(year, month) {
  return new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
}

export function shiftMonth(year, month, delta) {
  const zeroBased = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(zeroBased / 12);
  const nextMonth = ((zeroBased % 12) + 12) % 12 + 1;
  return { year: nextYear, month: nextMonth };
}

export function formatMonthYearHeading(year, month) {
  return `${MONTH_LONG[month - 1]} ${year}`;
}

/**
 * Builds rows of 7 cells for a calendar month grid.
 * Days strictly before todayKey are marked disabled: true.
 */
export function buildCalendarGrid(year, month, todayKey, selectedKey = '') {
  const daysInMonth = getDaysInMonth(year, month);
  const firstWeekday = getFirstWeekdayOfMonth(year, month);
  const cells = [];

  for (let i = 0; i < firstWeekday; i++) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const dateKey = toDateKey(year, month, day);
    cells.push({
      day,
      dateKey,
      isToday: dateKey === todayKey,
      isSelected: Boolean(selectedKey) && dateKey === selectedKey,
      disabled: Boolean(todayKey) && dateKey < todayKey,
    });
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }

  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) {
    weeks.push(cells.slice(i, i + 7));
  }
  return weeks;
}

// ── Form validation ──────────────────────────────────────────────────────────

function parseWholeNumber(raw) {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw)) return { ok: false, reason: 'not_whole' };
    return { ok: true, value: raw };
  }
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return { ok: false, reason: 'empty' };
  if (!/^\d+$/.test(s)) return { ok: false, reason: 'not_whole' };
  return { ok: true, value: parseInt(s, 10) };
}

function validateAmountField(raw, label, { requirePositive = false } = {}) {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { ok: false, error: `Enter a valid ${label}.` };
    if (raw < 0) return { ok: false, error: 'Amount cannot be negative.' };
    if (requirePositive && raw <= 0) return { ok: false, error: `${label.charAt(0).toUpperCase() + label.slice(1)} must be greater than 0.` };
    if (Math.floor(raw) > 999999999) {
      return { ok: false, error: 'Up to 9 digits allowed before the decimal point.' };
    }
    if (Math.abs(raw * 100 - Math.round(raw * 100)) > 1e-6) {
      return { ok: false, error: 'At most 2 decimal places allowed.' };
    }
    return { ok: true, value: Math.round(raw * 100) / 100 };
  }

  const s = String(raw == null ? '' : raw).trim();
  if (!s) return { ok: false, error: `Please enter ${label}.` };
  if (s.startsWith('-')) return { ok: false, error: 'Amount cannot be negative.' };
  if (!/^\d+(\.\d+)?$/.test(s)) {
    return { ok: false, error: `Enter a valid ${label} (0 or more).` };
  }
  const [intPart, decPart] = s.split('.');
  if (intPart.length > 9) {
    return { ok: false, error: 'Up to 9 digits allowed before the decimal point.' };
  }
  if (decPart && decPart.length > 2) {
    return { ok: false, error: 'At most 2 decimal places allowed.' };
  }
  const num = Number(s);
  if (!Number.isFinite(num) || num < 0) {
    return { ok: false, error: `Enter a valid ${label}.` };
  }
  if (requirePositive && num <= 0) {
    return { ok: false, error: `${label.charAt(0).toUpperCase() + label.slice(1)} must be greater than 0.` };
  }
  return { ok: true, value: Math.round(num * 100) / 100 };
}

/**
 * Validates the Customer Met recovery form questions dynamically.
 * Returns { valid: true, errors: {}, value: {...} } or { valid: false, errors: {...}, value: null }.
 */
export function validateRecoveryForm(draft, options = {}) {
  const input = draft || {};
  const errors = {};
  const submittedAt = options.submittedAt || new Date().toISOString();

  // Q1: Did the customer pay the amount? (Yes / No)
  if (input.didPay !== true && input.didPay !== false) {
    errors.didPay = 'Please choose Yes or No.';
    return { valid: false, errors, value: null };
  }

  if (input.didPay === true) {
    // Q2: How much did the customer pay? Full Amount / Partial Amount
    if (input.paymentType !== 'FULL' && input.paymentType !== 'PARTIAL') {
      errors.paymentType = 'Please choose Full Amount or Partial Amount.';
      return { valid: false, errors, value: null };
    }

    const paidRes = validateAmountField(input.amountPaid, 'amount paid', { requirePositive: true });
    if (!paidRes.ok) {
      errors.amountPaid = paidRes.error;
    }

    if (input.paymentType === 'FULL') {
      if (Object.keys(errors).length > 0) {
        return { valid: false, errors, value: null };
      }
      return {
        valid: true,
        errors: {},
        value: {
          paymentStatus: 'FULLY_PAID',
          amountPaid: paidRes.value,
          promisedPaymentDate: null,
          promisedAmount: null,
          followUpMentioned: null,
          followUpDate: null,
          submittedAt,
        },
      };
    }

    // PARTIAL
    const promisedPaymentDate = String(input.promisedPaymentDate || '').trim();
    if (!promisedPaymentDate) {
      errors.promisedPaymentDate = 'Please select promised payment date.';
    } else if (!isValidDateKey(promisedPaymentDate)) {
      errors.promisedPaymentDate = 'Please select a valid date.';
    } else if (options.todayKey && promisedPaymentDate < options.todayKey) {
      errors.promisedPaymentDate = 'Promised payment date cannot be in the past.';
    }

    const promRes = validateAmountField(input.promisedAmount, 'promised amount', { requirePositive: true });
    if (!promRes.ok) {
      errors.promisedAmount = promRes.error;
    }

    if (Object.keys(errors).length > 0) {
      return { valid: false, errors, value: null };
    }

    return {
      valid: true,
      errors: {},
      value: {
        paymentStatus: 'PARTIALLY_PAID',
        amountPaid: paidRes.value,
        promisedPaymentDate,
        promisedAmount: promRes.value,
        followUpMentioned: null,
        followUpDate: null,
        submittedAt,
      },
    };
  }

  // didPay === false
  if (input.followUpMentioned !== true && input.followUpMentioned !== false) {
    errors.followUpMentioned = 'Please choose Yes or No.';
    return { valid: false, errors, value: null };
  }

  let followUpDate = null;
  if (input.followUpMentioned === true) {
    const rawDate = String(input.followUpDate || '').trim();
    if (!rawDate) {
      errors.followUpDate = 'Please select follow-up date.';
    } else if (!isValidDateKey(rawDate)) {
      errors.followUpDate = 'Please select a valid date.';
    } else if (options.todayKey && rawDate < options.todayKey) {
      errors.followUpDate = 'Follow-up date cannot be in the past.';
    }
    followUpDate = rawDate;
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors, value: null };
  }

  return {
    valid: true,
    errors: {},
    value: {
      paymentStatus: 'NOT_PAID',
      amountPaid: 0,
      promisedPaymentDate: null,
      promisedAmount: null,
      followUpMentioned: input.followUpMentioned,
      followUpDate,
      submittedAt,
    },
  };
}

export function recoveryFormToDraft(form) {
  if (!form || typeof form !== 'object') {
    return { ...INITIAL_RECOVERY_FORM_DRAFT };
  }
  if (form.paymentStatus === 'FULLY_PAID') {
    return {
      ...INITIAL_RECOVERY_FORM_DRAFT,
      didPay: true,
      paymentType: 'FULL',
      amountPaid: form.amountPaid != null ? String(form.amountPaid) : '',
    };
  }
  if (form.paymentStatus === 'PARTIALLY_PAID') {
    return {
      ...INITIAL_RECOVERY_FORM_DRAFT,
      didPay: true,
      paymentType: 'PARTIAL',
      amountPaid: form.amountPaid != null ? String(form.amountPaid) : '',
      promisedPaymentDate: form.promisedPaymentDate || '',
      promisedAmount: form.promisedAmount != null ? String(form.promisedAmount) : '',
    };
  }
  if (form.paymentStatus === 'NOT_PAID') {
    return {
      ...INITIAL_RECOVERY_FORM_DRAFT,
      didPay: false,
      followUpMentioned: typeof form.followUpMentioned === 'boolean' ? form.followUpMentioned : null,
      followUpDate: form.followUpDate || '',
    };
  }
  return { ...INITIAL_RECOVERY_FORM_DRAFT };
}

// ── CompleteScreen enabled-state rules ───────────────────────────────────────

export function computeCompleteScreenState({
  submitting = false,
  checkingPhoto = false,
  needsEndPhoto = false,
  hasEndPhoto = true,
  hasProofPhoto = false,
  customerMet = null,
  visitRemarks = '',
  recoveryForm = null,
  nextFollowUpDate = '',
}) {
  const trimmedRemarks = String(visitRemarks || '').trim();
  const photoCheckIdle = !checkingPhoto;
  const endPhotoReady = !needsEndPhoto || Boolean(hasEndPhoto);
  const proofPhotoReady = Boolean(hasProofPhoto);
  const optionChosen = customerMet !== null && customerMet !== undefined;
  const remarksValid = trimmedRemarks.length > 0;
  const hasSubmittedForm = isSubmittedRecoveryFormValid(recoveryForm);
  const hasFollowUpDate = isValidDateKey(nextFollowUpDate);
  const outcomeStepReady =
    customerMet === true
      ? hasSubmittedForm
      : customerMet === false
      ? hasFollowUpDate
      : false;

  const canFillForm =
    !submitting &&
    customerMet === true &&
    remarksValid;

  const canEndRecovery =
    !submitting &&
    photoCheckIdle &&
    endPhotoReady &&
    optionChosen &&
    remarksValid &&
    outcomeStepReady &&
    proofPhotoReady;

  let missingText = '';
  if (!submitting) {
    if (checkingPhoto) {
      missingText = 'Checking speedometer photo...';
    } else if (needsEndPhoto && !hasEndPhoto) {
      missingText = 'Capture ending speedometer photo to proceed';
    } else if (!optionChosen) {
      missingText = 'Select Visited or Not visited to proceed';
    } else if (!remarksValid) {
      missingText = 'Add remarks to continue';
    } else if (customerMet === true && !hasSubmittedForm) {
      missingText = 'Fill and submit the form to continue';
    } else if (customerMet === false && !hasFollowUpDate) {
      missingText = 'Add a follow-up date to continue';
    } else if (!proofPhotoReady) {
      missingText = 'Add a photo proof to continue';
    }
  }

  return {
    canFillForm,
    canEndRecovery,
    missingText,
    hasSubmittedForm,
    hasFollowUpDate,
  };
}

// ── Profile upcoming visit reminder ──────────────────────────────────────────

function extractSessionCustomerNames(session) {
  if (!session || typeof session !== 'object') return [];
  if (Array.isArray(session.customerNames) && session.customerNames.length > 0) {
    return session.customerNames
      .map((n) => String(n || '').trim())
      .filter(Boolean);
  }
  if (session.customerName && String(session.customerName).trim()) {
    return [String(session.customerName).trim()];
  }
  return [];
}

/**
 * Computes the upcoming visit reminder from loaded sessions (including offline pending).
 * Returns null if there are no upcoming visits (nextVisitDate >= todayKey in IST).
 */
export function buildUpcomingVisitReminder(sessions, now = new Date()) {
  if (!Array.isArray(sessions) || sessions.length === 0) return null;
  const todayKey = getTodayISTKey(now);

  const byDate = new Map();
  for (const session of sessions) {
    const isNotVisited = session?.customerMet === false || session?.customerMet === 'false';
    const nextDate = isNotVisited
      ? session?.nextFollowUpDate || session?.recoveryForm?.nextVisitDate
      : session?.recoveryForm?.nextVisitDate;
    if (!isValidDateKey(nextDate)) continue;
    if (nextDate < todayKey) continue;

    if (!byDate.has(nextDate)) {
      byDate.set(nextDate, []);
    }
    const names = extractSessionCustomerNames(session);
    const existing = byDate.get(nextDate);
    for (const name of names) {
      if (!existing.includes(name)) {
        existing.push(name);
      }
    }
  }

  if (byDate.size === 0) return null;

  const sortedDates = Array.from(byDate.keys()).sort((a, b) => a.localeCompare(b));
  const groups = sortedDates.map((dateKey) => ({
    dateKey,
    formattedDate: formatLongDate(dateKey),
    isToday: dateKey === todayKey,
    names: byDate.get(dateKey),
    namesText: byDate.get(dateKey).join(', '),
  }));

  return {
    todayKey,
    nearest: groups[0],
    others: groups.slice(1),
    moreCount: groups.length - 1,
  };
}
