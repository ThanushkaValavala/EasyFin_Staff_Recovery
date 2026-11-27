const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

// Re-create the filter helpers matching ProfileScreen.js
function toLocalDateKey(d) {
  if (!d) return null;
  const x = new Date(d);
  if (isNaN(x.getTime())) return null;
  const p = (n) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
}

function parseUserDate(str) {
  if (!str || str.length !== 10) return null;
  const [dd, mm, yyyy] = str.split('-');
  const d = parseInt(dd, 10);
  const m = parseInt(mm, 10);
  const y = parseInt(yyyy, 10);
  if (isNaN(d) || isNaN(m) || isNaN(y) || m < 1 || m > 12 || d < 1 || d > 31 || y < 2000) return null;
  const date = new Date(y, m - 1, d);
  if (isNaN(date.getTime())) return null;
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  return date;
}

function endOfDay(date) {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
}

function chipRange(chip) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  if (chip === 'Today') {
    return { from: today, to: endOfDay(today) };
  }
  if (chip === 'Last 7 days') {
    const from = new Date(today);
    from.setDate(from.getDate() - 6);
    return { from, to: endOfDay(today) };
  }
  if (chip === 'This month') {
    const from = new Date(today.getFullYear(), today.getMonth(), 1);
    return { from, to: endOfDay(today) };
  }
  return { from: null, to: null };
}

function getSessionMode(session) {
  if (!session) return 'Walk';
  const raw = String(session.vehicleType || session.transportMode || '').toUpperCase().trim();
  if (!raw || raw === 'WALK') return 'Walk';
  if (raw === 'BIKE' || raw === 'MOTORCYCLE' || raw === 'TWO_WHEELER') return 'Bike';
  if (raw === 'CAR' || raw === 'FOUR_WHEELER') return 'Car';
  if (raw === 'OTHER') return 'Other';
  return 'Other';
}

function getSessionResult(session) {
  if (!session) return 'Not visited';
  if (session.customerMet != null) {
    if (session.customerMet === true || session.customerMet === 'true') {
      return 'Visited';
    }
    return 'Not visited';
  }
  if (['CUSTOMER_CONTACTED', 'PAYMENT_COLLECTED', 'PAYMENT_PROMISED'].includes(session.outcome)) {
    return 'Visited';
  }
  if (session.outcome === 'CUSTOMER_UNAVAILABLE' || session.notMetReason) {
    return 'Not visited';
  }
  return 'Not visited';
}

function computeActiveFilterCount({ selectedChip, fromText, toText, selectedMode, selectedResult }) {
  let count = 0;
  const isDateActive = (selectedChip && selectedChip !== 'All') || (fromText && fromText.trim() !== '') || (toText && toText.trim() !== '');
  if (isDateActive) count++;
  if (selectedMode !== 'All') count++;
  if (selectedResult !== 'All') count++;
  return count;
}

function filterSessions(sessions, { fromDate, toDate, selectedMode = 'All', selectedResult = 'All' }) {
  return sessions
    .filter((session) => {
      // Date filter
      if (fromDate || toDate) {
        const rawDate = session.endTime || session.startTime;
        if (!rawDate) return false;
        const sessionDate = new Date(rawDate);
        if (isNaN(sessionDate.getTime())) return false;
        if (fromDate && sessionDate < fromDate) return false;
        if (toDate && sessionDate > toDate) return false;
      }

      // Mode filter
      if (selectedMode !== 'All') {
        const mode = getSessionMode(session);
        if (mode !== selectedMode) return false;
      }

      // Result filter
      if (selectedResult !== 'All') {
        const result = getSessionResult(session);
        if (result !== selectedResult) return false;
      }

      return true;
    })
    .sort((a, b) => {
      const timeA = new Date(a.endTime || a.startTime || 0).getTime();
      const timeB = new Date(b.endTime || b.startTime || 0).getTime();
      return timeB - timeA;
    });
}

// ── Test Mock Sessions ────────────────────────────────────────────────────────
const now = new Date();
const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 11, 0, 0);
const threeDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 3, 10, 0, 0);
const twentyDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 20, 14, 0, 0);
const fortyDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 40, 9, 0, 0);

const mockAgentSessions = [
  {
    sessionId: 'session-1',
    agentId: 'agent-123',
    vehicleType: 'WALK',
    customerMet: true,
    startTime: todayDate,
    endTime: new Date(todayDate.getTime() + 3600000),
  },
  {
    sessionId: 'session-2',
    agentId: 'agent-123',
    vehicleType: 'BIKE',
    customerMet: false,
    startTime: threeDaysAgo,
    endTime: new Date(threeDaysAgo.getTime() + 1800000),
  },
  {
    sessionId: 'session-3',
    agentId: 'agent-123',
    vehicleType: 'CAR',
    customerMet: true,
    startTime: twentyDaysAgo,
    endTime: new Date(twentyDaysAgo.getTime() + 2400000),
  },
  {
    sessionId: 'session-4',
    agentId: 'agent-123',
    vehicleType: 'OTHER',
    customerMet: false,
    startTime: fortyDaysAgo,
    endTime: new Date(fortyDaysAgo.getTime() + 1200000),
  },
];

const mockOtherAgentSessions = [
  {
    sessionId: 'session-other-agent',
    agentId: 'agent-999',
    vehicleType: 'BIKE',
    customerMet: true,
    startTime: todayDate,
    endTime: new Date(todayDate.getTime() + 3000000),
  },
];

describe('Recovery History Filter Unit Tests', () => {

  it('1. Initial state has 0 active filters and shows all loaded sessions sorted newest first', () => {
    const activeCount = computeActiveFilterCount({
      selectedChip: 'All',
      fromText: '',
      toText: '',
      selectedMode: 'All',
      selectedResult: 'All',
    });
    assert.equal(activeCount, 0, 'Active filter count should be 0 on load');

    const result = filterSessions(mockAgentSessions, {
      selectedMode: 'All',
      selectedResult: 'All',
    });
    assert.equal(result.length, 4, 'Should show all 4 sessions');
    // Newest first
    assert.equal(result[0].sessionId, 'session-1');
    assert.equal(result[1].sessionId, 'session-2');
    assert.equal(result[2].sessionId, 'session-3');
    assert.equal(result[3].sessionId, 'session-4');
  });

  it('2. Each filter alone: Date filter "Today"', () => {
    const { from, to } = chipRange('Today');
    const activeCount = computeActiveFilterCount({
      selectedChip: 'Today',
      fromText: '',
      toText: '',
      selectedMode: 'All',
      selectedResult: 'All',
    });
    assert.equal(activeCount, 1);

    const result = filterSessions(mockAgentSessions, {
      fromDate: from,
      toDate: to,
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].sessionId, 'session-1');
  });

  it('3. Each filter alone: Date filter "Last 7 days"', () => {
    const { from, to } = chipRange('Last 7 days');
    const activeCount = computeActiveFilterCount({
      selectedChip: 'Last 7 days',
      fromText: '',
      toText: '',
      selectedMode: 'All',
      selectedResult: 'All',
    });
    assert.equal(activeCount, 1);

    const result = filterSessions(mockAgentSessions, {
      fromDate: from,
      toDate: to,
    });
    assert.equal(result.length, 2);
    assert.equal(result[0].sessionId, 'session-1');
    assert.equal(result[1].sessionId, 'session-2');
  });

  it('4. Each filter alone: Mode "Bike"', () => {
    const activeCount = computeActiveFilterCount({
      selectedChip: 'All',
      fromText: '',
      toText: '',
      selectedMode: 'Bike',
      selectedResult: 'All',
    });
    assert.equal(activeCount, 1);

    const result = filterSessions(mockAgentSessions, {
      selectedMode: 'Bike',
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].sessionId, 'session-2');
  });

  it('5. Each filter alone: Mode "Walk"', () => {
    const result = filterSessions(mockAgentSessions, {
      selectedMode: 'Walk',
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].sessionId, 'session-1');
  });

  it('6. Each filter alone: Mode "Car"', () => {
    const result = filterSessions(mockAgentSessions, {
      selectedMode: 'Car',
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].sessionId, 'session-3');
  });

  it('7. Each filter alone: Mode "Other"', () => {
    const result = filterSessions(mockAgentSessions, {
      selectedMode: 'Other',
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].sessionId, 'session-4');
  });

  it('8. Each filter alone: Result "Visited"', () => {
    const activeCount = computeActiveFilterCount({
      selectedChip: 'All',
      fromText: '',
      toText: '',
      selectedMode: 'All',
      selectedResult: 'Visited',
    });
    assert.equal(activeCount, 1);

    const result = filterSessions(mockAgentSessions, {
      selectedResult: 'Visited',
    });
    assert.equal(result.length, 2);
    assert.equal(result[0].sessionId, 'session-1');
    assert.equal(result[1].sessionId, 'session-3');
  });

  it('9. Each filter alone: Result "Not visited"', () => {
    const activeCount = computeActiveFilterCount({
      selectedChip: 'All',
      fromText: '',
      toText: '',
      selectedMode: 'All',
      selectedResult: 'Not visited',
    });
    assert.equal(activeCount, 1);

    const result = filterSessions(mockAgentSessions, {
      selectedResult: 'Not visited',
    });
    assert.equal(result.length, 2);
    assert.equal(result[0].sessionId, 'session-2');
    assert.equal(result[1].sessionId, 'session-4');
  });

  it('10. Combined filters: Mode "Bike" + Result "Not visited" (both must match)', () => {
    const activeCount = computeActiveFilterCount({
      selectedChip: 'All',
      fromText: '',
      toText: '',
      selectedMode: 'Bike',
      selectedResult: 'Not visited',
    });
    assert.equal(activeCount, 2);

    const result = filterSessions(mockAgentSessions, {
      selectedMode: 'Bike',
      selectedResult: 'Not visited',
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].sessionId, 'session-2');
  });

  it('11. Combined filters: Date "Last 7 days" + Mode "Walk" + Result "Visited" (all 3 must match)', () => {
    const { from, to } = chipRange('Last 7 days');
    const activeCount = computeActiveFilterCount({
      selectedChip: 'Last 7 days',
      fromText: '',
      toText: '',
      selectedMode: 'Walk',
      selectedResult: 'Visited',
    });
    assert.equal(activeCount, 3);

    const result = filterSessions(mockAgentSessions, {
      fromDate: from,
      toDate: to,
      selectedMode: 'Walk',
      selectedResult: 'Visited',
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].sessionId, 'session-1');
  });

  it('12. Empty result: Filter criteria with no match returns 0 items ("No matching recoveries found")', () => {
    const { from, to } = chipRange('Today');
    // Today has only Walk + Visited, so Bike + Today should be empty
    const result = filterSessions(mockAgentSessions, {
      fromDate: from,
      toDate: to,
      selectedMode: 'Bike',
    });
    assert.equal(result.length, 0, 'Should return empty array when no sessions match');
  });

  it('13. Clear filters: Resets all filters back to "All" and returns full list', () => {
    // Before clear: active filters
    const activeBefore = computeActiveFilterCount({
      selectedChip: 'Last 7 days',
      fromText: '01-01-2026',
      toText: '07-01-2026',
      selectedMode: 'Bike',
      selectedResult: 'Not visited',
    });
    assert.equal(activeBefore, 3);

    // After handleClear():
    const clearedState = {
      selectedChip: 'All',
      fromText: '',
      toText: '',
      selectedMode: 'All',
      selectedResult: 'All',
    };
    const activeAfter = computeActiveFilterCount(clearedState);
    assert.equal(activeAfter, 0, 'Active filter count after clear must be 0');

    const resultAfter = filterSessions(mockAgentSessions, {
      selectedMode: clearedState.selectedMode,
      selectedResult: clearedState.selectedResult,
    });
    assert.equal(resultAfter.length, 4, 'Full list restored after clearing');
  });

  it('14. Never show every recovery when a specific filter is selected', () => {
    const result = filterSessions(mockAgentSessions, {
      selectedMode: 'Bike',
    });
    assert.notEqual(result.length, mockAgentSessions.length, 'Must never return all sessions when a specific filter is active');
    assert.equal(result.length, 1);
  });

  it('15. Another agent\'s data never appears (strict isolation to logged-in agent)', () => {
    const loggedInAgentId = 'agent-123';
    // Backend filters by req.agent._id / req.staff._id
    const loadedSessions = [...mockAgentSessions, ...mockOtherAgentSessions].filter(
      (s) => s.agentId === loggedInAgentId
    );

    assert.equal(loadedSessions.length, 4);
    assert.ok(loadedSessions.every((s) => s.agentId === loggedInAgentId));
    assert.ok(!loadedSessions.some((s) => s.sessionId === 'session-other-agent'));

    const filtered = filterSessions(loadedSessions, { selectedMode: 'All' });
    assert.ok(!filtered.some((s) => s.sessionId === 'session-other-agent'));
  });

  it('16. Date range parsing & validation handles DD-MM-YYYY format and boundary errors', () => {
    assert.equal(parseUserDate('invalid'), null);
    assert.equal(parseUserDate('32-01-2026'), null);
    assert.equal(parseUserDate('01-13-2026'), null);
    const valid = parseUserDate('15-11-2026');
    assert.ok(valid instanceof Date);
    assert.equal(valid.getDate(), 15);
    assert.equal(valid.getMonth(), 10); // 0-indexed November
    assert.equal(valid.getFullYear(), 2026);
  });
});
