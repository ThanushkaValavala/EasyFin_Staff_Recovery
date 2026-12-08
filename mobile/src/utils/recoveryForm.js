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
  visitsCount: '',
  visitsMetCount: '',
  amountCollected: '',
  nextVisitDate: '',
  promisedAmount: '',
  addressNotFound: null,
};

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

function validateAmountField(raw, label) {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { ok: false, error: `Enter a valid ${label}.` };
    if (raw < 0) return { ok: false, error: 'Amount cannot be negative.' };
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
  return { ok: true, value: Math.round(num * 100) / 100 };
}

export function shouldShowVisitsMetField(visitsCountRaw) {
  const parsed = parseWholeNumber(visitsCountRaw);
  return parsed.ok && parsed.value > 0;
}

/**
 * Validates all 5 recovery form questions.
 * Returns { valid: true, errors: {}, value: {...} } or { valid: false, errors: {...}, value: null }.
 */
export function validateRecoveryForm(draft, options = {}) {
  const input = draft || {};
  const errors = {};

  // 1. Number of visits for the customer (0..99)
  const vRes = parseWholeNumber(input.visitsCount);
  let visitsCount = null;
  if (!vRes.ok) {
    errors.visitsCount =
      vRes.reason === 'empty'
        ? 'Please enter number of visits.'
        : 'Enter a whole number from 0 to 99.';
  } else if (vRes.value < 0 || vRes.value > 99) {
    errors.visitsCount = vRes.value > 99 ? 'Cannot be more than 99.' : 'Enter a whole number from 0 to 99.';
  } else {
    visitsCount = vRes.value;
  }

  // 1a. Number of visits when customer was met (only when visitsCount > 0)
  let visitsMetCount = 0;
  if (visitsCount !== null && visitsCount > 0) {
    const mRes = parseWholeNumber(input.visitsMetCount);
    if (!mRes.ok) {
      errors.visitsMetCount =
        mRes.reason === 'empty'
          ? 'Please enter number of visits when customer was met.'
          : `Enter a whole number from 0 to ${visitsCount}.`;
    } else if (mRes.value < 0) {
      errors.visitsMetCount = `Enter a whole number from 0 to ${visitsCount}.`;
    } else if (mRes.value > visitsCount) {
      errors.visitsMetCount = `Cannot be more than ${visitsCount}`;
    } else {
      visitsMetCount = mRes.value;
    }
  } else {
    visitsMetCount = 0;
  }

  // 2. Amount collected (Rs)
  const colRes = validateAmountField(input.amountCollected, 'amount collected');
  if (!colRes.ok) {
    errors.amountCollected = colRes.error;
  }

  // 3. Next day to visit
  const nextVisitDate = String(input.nextVisitDate || '').trim();
  if (!nextVisitDate) {
    errors.nextVisitDate = 'Please select next day to visit.';
  } else if (!isValidDateKey(nextVisitDate)) {
    errors.nextVisitDate = 'Please select a valid date.';
  } else if (options.todayKey && nextVisitDate < options.todayKey) {
    errors.nextVisitDate = 'Next visit date cannot be in the past.';
  }

  // 4. Promised amount (Rs)
  const promRes = validateAmountField(input.promisedAmount, 'promised amount');
  if (!promRes.ok) {
    errors.promisedAmount = promRes.error;
  }

  // 5. Address not found? (boolean)
  if (input.addressNotFound !== true && input.addressNotFound !== false) {
    errors.addressNotFound = 'Please choose Yes or No.';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors, value: null };
  }

  return {
    valid: true,
    errors: {},
    value: {
      visitsCount,
      visitsMetCount,
      amountCollected: colRes.value,
      nextVisitDate,
      promisedAmount: promRes.value,
      addressNotFound: input.addressNotFound,
      submittedAt: options.submittedAt || new Date().toISOString(),
    },
  };
}

export function recoveryFormToDraft(form) {
  if (!form || typeof form !== 'object') {
    return { ...INITIAL_RECOVERY_FORM_DRAFT };
  }
  return {
    visitsCount: form.visitsCount != null ? String(form.visitsCount) : '',
    visitsMetCount: form.visitsMetCount != null ? String(form.visitsMetCount) : '',
    amountCollected: form.amountCollected != null ? String(form.amountCollected) : '',
    nextVisitDate: form.nextVisitDate || '',
    promisedAmount: form.promisedAmount != null ? String(form.promisedAmount) : '',
    addressNotFound: typeof form.addressNotFound === 'boolean' ? form.addressNotFound : null,
  };
}

// ── CompleteScreen enabled-state rules ───────────────────────────────────────

export function computeCompleteScreenState({
  submitting = false,
  checkingPhoto = false,
  needsEndPhoto = false,
  hasEndPhoto = true,
  customerMet = null,
  visitedNames = [],
  visitRemarks = '',
  recoveryForm = null,
  nextFollowUpDate = '',
  needsProofPhoto = true,
  hasProofPhoto = false,
}) {
  const trimmedRemarks = String(visitRemarks || '').trim();
  const hasValidNames =
    customerMet === true &&
    Array.isArray(visitedNames) &&
    visitedNames.some((n) => String(n || '').trim().length > 0);
  const photoCheckIdle = !checkingPhoto;
  const endPhotoReady = !needsEndPhoto || Boolean(hasEndPhoto);
  const proofPhotoReady = !needsProofPhoto || Boolean(hasProofPhoto);
  const optionChosen = customerMet === true || customerMet === false;
  const remarksValid = trimmedRemarks.length > 0;
  const hasSubmittedForm = Boolean(
    recoveryForm &&
      typeof recoveryForm === 'object' &&
      isValidDateKey(recoveryForm.nextVisitDate)
  );
  const hasFollowUpDate = isValidDateKey(nextFollowUpDate);

  const canFillForm =
    !submitting &&
    customerMet === true &&
    hasValidNames &&
    remarksValid;

  const outcomeDetailsReady =
    customerMet === true
      ? hasValidNames && hasSubmittedForm
      : customerMet === false
      ? hasFollowUpDate
      : false;

  const canEndRecovery =
    !submitting &&
    photoCheckIdle &&
    endPhotoReady &&
    remarksValid &&
    optionChosen &&
    outcomeDetailsReady &&
    proofPhotoReady;

  let missingText = '';
  if (!submitting) {
    if (checkingPhoto) {
      missingText = 'Checking speedometer photo...';
    } else if (needsEndPhoto && !hasEndPhoto) {
      missingText = 'Capture ending speedometer photo to proceed';
    } else if (!remarksValid) {
      missingText = 'Add remarks to continue';
    } else if (!optionChosen) {
      missingText = 'Select Visited or Not visited to proceed';
    } else if (customerMet === true && !hasValidNames) {
      missingText = 'Enter person name to proceed';
    } else if (customerMet === true && !hasSubmittedForm) {
      missingText = 'Fill and submit the recovery form to continue';
    } else if (customerMet === false && !hasFollowUpDate) {
      missingText = 'Select Next Follow-up Date to continue';
    } else if (needsProofPhoto && !hasProofPhoto) {
      missingText = 'Capture proof of recovery photo to continue';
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
  if (Array.isArray(session.plannedNames) && session.plannedNames.length > 0) {
    return session.plannedNames
      .map((n) => String(n || '').trim())
      .filter(Boolean);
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
    const nextDate = session?.recoveryForm?.nextVisitDate || session?.nextFollowUpDate;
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
