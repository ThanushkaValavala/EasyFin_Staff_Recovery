const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const VALID_RANGES = new Set(['today', 'week', 'month', 'custom']);
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatDateKey(year, month1To12, day) {
  return `${year}-${pad2(month1To12)}-${pad2(day)}`;
}

/**
 * Parse a strict YYYY-MM-DD calendar date into { year, month, day, utcDayMs }.
 * Returns null if invalid (e.g. 2026-02-30).
 */
function parseDateKey(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = DATE_KEY_RE.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const utcDayMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  const check = new Date(utcDayMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day, dateKey: trimmed, utcDayMs };
}

function istDayStartToUtc(year, month1To12, day) {
  return new Date(Date.UTC(year, month1To12 - 1, day, 0, 0, 0, 0) - IST_OFFSET_MS);
}

function istDayEndToUtc(year, month1To12, day) {
  return new Date(Date.UTC(year, month1To12 - 1, day, 23, 59, 59, 999) - IST_OFFSET_MS);
}

function getIstDateParts(now = new Date()) {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth() + 1,
    day: ist.getUTCDate(),
    dayOfWeek: ist.getUTCDay(), // 0 = Sun, 1 = Mon, ..., 6 = Sat
  };
}

function getIstDateKey(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;
  const { year, month, day } = getIstDateParts(d);
  return formatDateKey(year, month, day);
}

function dateKeyFromUtcDayMs(utcDayMs) {
  const d = new Date(utcDayMs);
  return formatDateKey(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function shiftDateKey(dateKey, deltaDays) {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return null;
  return dateKeyFromUtcDayMs(parsed.utcDayMs + deltaDays * DAY_MS);
}

function buildPeriodFromKeys(range, fromKey, toKey) {
  const parsedFrom = parseDateKey(fromKey);
  const parsedTo = parseDateKey(toKey);
  if (!parsedFrom || !parsedTo) return null;
  return {
    range,
    from: parsedFrom.dateKey,
    to: parsedTo.dateKey,
    startUtc: istDayStartToUtc(parsedFrom.year, parsedFrom.month, parsedFrom.day),
    endUtc: istDayEndToUtc(parsedTo.year, parsedTo.month, parsedTo.day),
  };
}

/**
 * Resolve the immediately preceding period for comparison:
 * - today -> yesterday
 * - week -> previous Monday-Sunday
 * - month -> previous calendar month
 * - custom -> period of equal length ending the day before `from`
 */
function resolvePreviousPeriod(period) {
  if (!period || !period.from || !period.to) return null;
  const parsedFrom = parseDateKey(period.from);
  const parsedTo = parseDateKey(period.to);
  if (!parsedFrom || !parsedTo) return null;

  if (period.range === 'today') {
    const prevKey = dateKeyFromUtcDayMs(parsedFrom.utcDayMs - DAY_MS);
    return buildPeriodFromKeys('today', prevKey, prevKey);
  }

  if (period.range === 'week') {
    const prevFrom = dateKeyFromUtcDayMs(parsedFrom.utcDayMs - 7 * DAY_MS);
    const prevTo = dateKeyFromUtcDayMs(parsedTo.utcDayMs - 7 * DAY_MS);
    return buildPeriodFromKeys('week', prevFrom, prevTo);
  }

  if (period.range === 'month') {
    const prevMonthYear = parsedFrom.month === 1 ? parsedFrom.year - 1 : parsedFrom.year;
    const prevMonth = parsedFrom.month === 1 ? 12 : parsedFrom.month - 1;
    const lastDay = new Date(Date.UTC(prevMonthYear, prevMonth, 0, 0, 0, 0, 0)).getUTCDate();
    return buildPeriodFromKeys(
      'month',
      formatDateKey(prevMonthYear, prevMonth, 1),
      formatDateKey(prevMonthYear, prevMonth, lastDay)
    );
  }

  // custom: equal length ending the day before from
  const inclusiveDays = Math.round((parsedTo.utcDayMs - parsedFrom.utcDayMs) / DAY_MS) + 1;
  const prevTo = dateKeyFromUtcDayMs(parsedFrom.utcDayMs - DAY_MS);
  const prevFrom = dateKeyFromUtcDayMs(parsedFrom.utcDayMs - inclusiveDays * DAY_MS);
  return buildPeriodFromKeys('custom', prevFrom, prevTo);
}

/**
 * Resolve period boundaries in Asia/Kolkata (UTC+05:30).
 * Returns { ok: true, range, from, to, startUtc, endUtc } or { ok: false, status: 400, message }.
 */
function resolveReportPeriod({ range, from, to, now = new Date() } = {}) {
  const normalizedRange = range === undefined ? 'today' : String(range).trim();
  if (!VALID_RANGES.has(normalizedRange)) {
    return {
      ok: false,
      status: 400,
      message: 'Invalid range. Expected one of: today, week, month, custom.',
    };
  }

  if (normalizedRange === 'custom') {
    const parsedFrom = parseDateKey(from);
    const parsedTo = parseDateKey(to);
    if (!parsedFrom || !parsedTo) {
      return {
        ok: false,
        status: 400,
        message: 'Custom range requires valid from and to dates in YYYY-MM-DD format.',
      };
    }
    if (parsedFrom.utcDayMs > parsedTo.utcDayMs) {
      return {
        ok: false,
        status: 400,
        message: 'Custom range from date must be on or before to date.',
      };
    }
    const inclusiveDays = Math.round((parsedTo.utcDayMs - parsedFrom.utcDayMs) / DAY_MS) + 1;
    if (inclusiveDays > 366) {
      return {
        ok: false,
        status: 400,
        message: 'Custom date range cannot exceed 366 days.',
      };
    }
    return {
      ok: true,
      range: 'custom',
      from: parsedFrom.dateKey,
      to: parsedTo.dateKey,
      startUtc: istDayStartToUtc(parsedFrom.year, parsedFrom.month, parsedFrom.day),
      endUtc: istDayEndToUtc(parsedTo.year, parsedTo.month, parsedTo.day),
    };
  }

  const { year, month, day, dayOfWeek } = getIstDateParts(now);

  if (normalizedRange === 'today') {
    const key = formatDateKey(year, month, day);
    return {
      ok: true,
      range: 'today',
      from: key,
      to: key,
      startUtc: istDayStartToUtc(year, month, day),
      endUtc: istDayEndToUtc(year, month, day),
    };
  }

  if (normalizedRange === 'week') {
    const offsetFromMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    const todayUtcDayMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
    const mondayDate = new Date(todayUtcDayMs - offsetFromMonday * DAY_MS);
    const sundayDate = new Date(mondayDate.getTime() + 6 * DAY_MS);

    const fromY = mondayDate.getUTCFullYear();
    const fromM = mondayDate.getUTCMonth() + 1;
    const fromD = mondayDate.getUTCDate();

    const toY = sundayDate.getUTCFullYear();
    const toM = sundayDate.getUTCMonth() + 1;
    const toD = sundayDate.getUTCDate();

    return {
      ok: true,
      range: 'week',
      from: formatDateKey(fromY, fromM, fromD),
      to: formatDateKey(toY, toM, toD),
      startUtc: istDayStartToUtc(fromY, fromM, fromD),
      endUtc: istDayEndToUtc(toY, toM, toD),
    };
  }

  // month
  const lastDayOfMonth = new Date(Date.UTC(year, month, 0, 0, 0, 0, 0)).getUTCDate();
  return {
    ok: true,
    range: 'month',
    from: formatDateKey(year, month, 1),
    to: formatDateKey(year, month, lastDayOfMonth),
    startUtc: istDayStartToUtc(year, month, 1),
    endUtc: istDayEndToUtc(year, month, lastDayOfMonth),
  };
}

/**
 * Compute 1-based week index (1..4) for a follow-up YYYY-MM-DD date relative to period [from, to].
 * Returns null if date is invalid or outside [from, to].
 */
function getFollowUpWeekNumber(followUpDateKey, periodFromKey, periodToKey) {
  const parsedFollowUp = parseDateKey(followUpDateKey);
  const parsedFrom = parseDateKey(periodFromKey);
  const parsedTo = parseDateKey(periodToKey);
  if (!parsedFollowUp || !parsedFrom || !parsedTo) return null;

  if (
    parsedFollowUp.utcDayMs < parsedFrom.utcDayMs ||
    parsedFollowUp.utcDayMs > parsedTo.utcDayMs
  ) {
    return null;
  }

  const dayOffset = Math.floor((parsedFollowUp.utcDayMs - parsedFrom.utcDayMs) / DAY_MS);
  if (dayOffset < 7) return 1;
  if (dayOffset < 14) return 2;
  if (dayOffset < 21) return 3;
  return 4;
}

function computeLoanDueAmount(loan) {
  if (!loan) return 0;
  const parsePart = (val) => {
    if (val === null || val === undefined || String(val).trim() === '') return 0;
    const num = Number(val);
    return Number.isFinite(num) ? num : 0;
  };
  return parsePart(loan.pendingEMI) + parsePart(loan.approxPendingFine);
}

function buildTrendData(metSessions, period, parseAmountFn) {
  const parsedFrom = parseDateKey(period?.from);
  const parsedTo = parseDateKey(period?.to);
  if (!parsedFrom || !parsedTo) {
    return { granularity: 'day', points: [], total: 0, bestPoint: null };
  }

  const inclusiveDays = Math.round((parsedTo.utcDayMs - parsedFrom.utcDayMs) / DAY_MS) + 1;
  const granularity = inclusiveDays <= 31 ? 'day' : 'week';
  const points = [];
  const indexByDate = new Map();

  if (granularity === 'day') {
    for (let i = 0; i < inclusiveDays; i += 1) {
      const dateKey = dateKeyFromUtcDayMs(parsedFrom.utcDayMs + i * DAY_MS);
      indexByDate.set(dateKey, points.length);
      points.push({ date: dateKey, amount: 0 });
    }
  } else {
    const numBlocks = Math.ceil(inclusiveDays / 7);
    for (let b = 0; b < numBlocks; b += 1) {
      const dateKey = dateKeyFromUtcDayMs(parsedFrom.utcDayMs + b * 7 * DAY_MS);
      points.push({ date: dateKey, amount: 0 });
    }
  }

  const startMs = period.startUtc.getTime();
  const endMs = period.endUtc.getTime();

  for (const sess of metSessions || []) {
    if (!sess || !sess.endTime) continue;
    const endDate = sess.endTime instanceof Date ? sess.endTime : new Date(sess.endTime);
    const endTimeMs = endDate.getTime();
    if (Number.isNaN(endTimeMs) || endTimeMs < startMs || endTimeMs > endMs) continue;

    const istKey = getIstDateKey(endDate);
    if (!istKey) continue;

    const amount = parseAmountFn(sess);
    if (amount === null || amount === 0) continue;

    if (granularity === 'day') {
      const idx = indexByDate.get(istKey);
      if (idx !== undefined) {
        points[idx].amount += amount;
      }
    } else {
      const parsedIst = parseDateKey(istKey);
      if (!parsedIst) continue;
      const dayOffset = Math.floor((parsedIst.utcDayMs - parsedFrom.utcDayMs) / DAY_MS);
      const blockIdx = Math.floor(dayOffset / 7);
      if (blockIdx >= 0 && blockIdx < points.length) {
        points[blockIdx].amount += amount;
      }
    }
  }

  let total = 0;
  let bestPoint = null;
  for (const pt of points) {
    total += pt.amount;
    if (pt.amount > 0 && (!bestPoint || pt.amount > bestPoint.amount)) {
      bestPoint = { date: pt.date, amount: pt.amount };
    }
  }

  return {
    granularity,
    points,
    total,
    bestPoint,
  };
}

module.exports = {
  IST_OFFSET_MS,
  parseDateKey,
  resolveReportPeriod,
  resolvePreviousPeriod,
  getFollowUpWeekNumber,
  getIstDateKey,
  shiftDateKey,
  computeLoanDueAmount,
  buildTrendData,
};
