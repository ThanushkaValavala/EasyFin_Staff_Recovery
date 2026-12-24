import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Modal,
  Linking,
  useWindowDimensions,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { adminApiGet } from '../api';
import DateCalendar from '../components/DateCalendar';
import { formatShortDate, getTodayISTKey } from '../utils/recoveryForm';

const FILTER_CHIPS = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This Week' },
  { key: 'month', label: 'This Month' },
  { key: 'custom', label: 'Custom' },
];

const HERO_RING_SIZE = 104;
const HERO_RING_THICKNESS = 11;
const HERO_RING_INNER = HERO_RING_SIZE - HERO_RING_THICKNESS * 2;

const DONUT_SIZE = 124;
const DONUT_THICKNESS = 18;
const DONUT_INNER = DONUT_SIZE - DONUT_THICKNESS * 2;

const BAR_MAX_HEIGHT = 96;
const TREND_HEIGHT = 128;

function formatINR(value) {
  const num = Number(value);
  const safe = Number.isFinite(num) ? num : 0;
  const isNegative = safe < 0;
  const abs = Math.abs(safe);
  const parts = abs.toFixed(abs % 1 === 0 ? 0 : 2).split('.');
  let intPart = parts[0];
  const decPart = parts[1] ? `.${parts[1]}` : '';

  if (intPart.length > 3) {
    const lastThree = intPart.slice(-3);
    const otherDigits = intPart.slice(0, -3);
    intPart = otherDigits.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + lastThree;
  }

  return `${isNegative ? '-' : ''}\u20B9${intPart}${decPart}`;
}

function shiftISTDateKey(dateKey, deltaDays) {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return '';
  const [y, m, d] = dateKey.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function getLastMonthISTRange(todayKey) {
  if (!todayKey || !/^\d{4}-\d{2}-\d{2}$/.test(todayKey)) {
    return { from: todayKey, to: todayKey };
  }
  const [y, m] = todayKey.split('-').map((n) => parseInt(n, 10));
  const prevYear = m === 1 ? y - 1 : y;
  const prevMonth = m === 1 ? 12 : m - 1;
  const lastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
  const mm = String(prevMonth).padStart(2, '0');
  const ddLast = String(lastDay).padStart(2, '0');
  return {
    from: `${prevYear}-${mm}-01`,
    to: `${prevYear}-${mm}-${ddLast}`,
  };
}

function formatRelativeUpdated(fetchedAtMs, nowMs) {
  if (!fetchedAtMs) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - fetchedAtMs) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h ago`;
}

function getInitials(name) {
  const cleaned = String(name || '').trim();
  if (!cleaned) return '?';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatShortCompactDate(dateKey) {
  const formatted = formatShortDate(dateKey);
  if (!formatted) return dateKey || '';
  const parts = formatted.split(' ');
  return parts.length >= 2 ? `${parts[0]} ${parts[1]}` : formatted;
}

function SectionHeader({ icon, title, rightNode }) {
  return (
    <View style={styles.sectionHeader}>
      <View style={styles.sectionHeaderLeft}>
        <Ionicons name={icon} size={16} color="#15803D" />
        <Text style={styles.sectionTitle}>{title}</Text>
      </View>
      {rightNode || null}
    </View>
  );
}

function ProgressRing({ percentage, size, thickness, innerSize, activeColor, trackColor, bgColor, centerTop, centerBottom }) {
  const pct = Math.max(0, Math.min(100, Number(percentage) || 0));
  const angle = (pct / 100) * 360;
  const rightDeg = Math.min(angle, 180) - 180;
  const leftDeg = angle > 180 ? angle - 360 : -180;
  const half = size / 2;

  return (
    <View style={{ width: size, height: size, borderRadius: half, backgroundColor: trackColor, justifyContent: 'center', alignItems: 'center', overflow: 'hidden' }}>
      <View style={{ position: 'absolute', top: 0, right: 0, width: half, height: size, overflow: 'hidden' }}>
        {pct > 0 ? (
          <View style={{ position: 'absolute', top: 0, left: -half, width: size, height: size, transform: [{ rotate: `${rightDeg}deg` }] }}>
            <View style={{ position: 'absolute', top: 0, right: 0, width: half, height: size, backgroundColor: activeColor }} />
          </View>
        ) : null}
      </View>
      <View style={{ position: 'absolute', top: 0, left: 0, width: half, height: size, overflow: 'hidden' }}>
        {pct > 50 ? (
          <View style={{ position: 'absolute', top: 0, left: 0, width: size, height: size, transform: [{ rotate: `${leftDeg}deg` }] }}>
            <View style={{ position: 'absolute', top: 0, left: 0, width: half, height: size, backgroundColor: activeColor }} />
          </View>
        ) : null}
      </View>
      <View style={{ width: innerSize, height: innerSize, borderRadius: innerSize / 2, backgroundColor: bgColor, justifyContent: 'center', alignItems: 'center' }}>
        {centerTop}
        {centerBottom}
      </View>
    </View>
  );
}

function ChangeChip({ value, invertGood = false, suffix = '', isPercent = false }) {
  if (value === null || value === undefined || value === 0) return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num === 0) return null;

  const isPositive = num > 0;
  const isGood = invertGood ? !isPositive : isPositive;
  const chipBg = isGood ? '#DCFCE7' : '#FEE2E2';
  const textColor = isGood ? '#15803D' : '#B91C1C';
  const iconName = isPositive ? 'arrow-up' : 'arrow-down';
  const absVal = Math.abs(num);
  const label = `${isPercent ? `${absVal}%` : absVal}${suffix}`;

  return (
    <View style={[styles.changeChip, { backgroundColor: chipBg }]}>
      <Ionicons name={iconName} size={11} color={textColor} />
      <Text style={[styles.changeChipText, { color: textColor }]}>{label}</Text>
    </View>
  );
}

function TrendLineChart({ points, chartWidth }) {
  const list = Array.isArray(points) ? points : [];
  if (list.length === 0) return null;

  const padX = 10;
  const padTop = 14;
  const padBottom = 14;
  const plotWidth = Math.max(120, chartWidth - padX * 2);
  const plotHeight = TREND_HEIGHT - padTop - padBottom;
  const maxVal = Math.max(1, ...list.map((p) => Number(p?.amount) || 0));

  const coords = list.map((pt, idx) => {
    const val = Math.max(0, Number(pt?.amount) || 0);
    const x = list.length === 1 ? padX + plotWidth / 2 : padX + (idx / (list.length - 1)) * plotWidth;
    const y = padTop + plotHeight - (val / maxVal) * plotHeight;
    return { x, y, val, date: pt.date };
  });

  const midIdx = Math.floor((list.length - 1) / 2);
  const xLabels =
    list.length === 1
      ? [formatShortCompactDate(list[0].date)]
      : list.length === 2
        ? [formatShortCompactDate(list[0].date), formatShortCompactDate(list[1].date)]
        : [
            formatShortCompactDate(list[0].date),
            formatShortCompactDate(list[midIdx].date),
            formatShortCompactDate(list[list.length - 1].date),
          ];

  return (
    <View>
      <View style={[styles.trendCanvas, { height: TREND_HEIGHT }]}>
        {[0.25, 0.5, 0.75, 1].map((frac) => (
          <View
            key={String(frac)}
            style={[
              styles.trendGridLine,
              { top: padTop + plotHeight * (1 - frac) },
            ]}
          />
        ))}

        {coords.map((pt, idx) => {
          if (idx === 0) return null;
          const prev = coords[idx - 1];
          const dx = pt.x - prev.x;
          const dy = pt.y - prev.y;
          const length = Math.hypot(dx, dy);
          const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
          const midX = (prev.x + pt.x) / 2;
          const midY = (prev.y + pt.y) / 2;
          return (
            <View
              key={`seg-${idx}`}
              style={{
                position: 'absolute',
                left: midX - length / 2,
                top: midY - 1.25,
                width: length,
                height: 2.5,
                backgroundColor: '#15803D',
                borderRadius: 2,
                transform: [{ rotate: `${angle}deg` }],
              }}
            />
          );
        })}

        {coords.map((pt, idx) => (
          <View
            key={`dot-${idx}`}
            style={{
              position: 'absolute',
              left: pt.x - 3.5,
              top: pt.y - 3.5,
              width: 7,
              height: 7,
              borderRadius: 3.5,
              backgroundColor: '#FFFFFF',
              borderWidth: 2,
              borderColor: '#15803D',
            }}
          />
        ))}
      </View>

      <View style={styles.trendXLabels}>
        {xLabels.map((lbl, idx) => (
          <Text key={`xl-${idx}`} style={styles.trendXLabelText}>
            {lbl}
          </Text>
        ))}
      </View>
    </View>
  );
}

export default function AdminReportsScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const todayKey = getTodayISTKey();

  const [branchName, setBranchName] = useState('');
  const [selectedRange, setSelectedRange] = useState('today');
  const [customFrom, setCustomFrom] = useState(todayKey);
  const [customTo, setCustomTo] = useState(todayKey);
  const [appliedCustom, setAppliedCustom] = useState({ from: todayKey, to: todayKey });
  const [customSheetVisible, setCustomSheetVisible] = useState(false);
  const [pickerTarget, setPickerTarget] = useState(null);
  const [customValidationError, setCustomValidationError] = useState('');

  const [reportData, setReportData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastFetchedAt, setLastFetchedAt] = useState(null);
  const [nowMs, setNowMs] = useState(Date.now());

  const [pdfDownloading, setPdfDownloading] = useState(false);
  const [pdfStatus, setPdfStatus] = useState(null);
  const [pdfError, setPdfError] = useState('');

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    SecureStore.getItemAsync('adminData')
      .then((raw) => {
        if (!active || !raw) return;
        const parsed = JSON.parse(raw);
        if (parsed?.branch) setBranchName(String(parsed.branch));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleAuthFailure = useCallback(async () => {
    await SecureStore.deleteItemAsync('adminToken');
    await SecureStore.deleteItemAsync('adminData');
    navigation.reset({ index: 0, routes: [{ name: 'Entry' }] });
  }, [navigation]);

  const fetchReports = useCallback(
    async (range, customDates) => {
      setLoading(true);
      setError('');
      setPdfStatus(null);
      setPdfError('');
      try {
        let query = `/admin/reports?range=${encodeURIComponent(range)}`;
        if (range === 'custom') {
          query += `&from=${encodeURIComponent(customDates.from)}&to=${encodeURIComponent(customDates.to)}`;
        }
        const res = await adminApiGet(query);
        setReportData(res || null);
        const now = Date.now();
        setLastFetchedAt(now);
        setNowMs(now);
      } catch (e) {
        if (e.status === 401 || e.status === 403) {
          await handleAuthFailure();
          return;
        }
        setError(
          e.isNetworkError || e.message === 'Network request failed'
            ? 'Unable to reach the server. Please check your connection and try again.'
            : e.message || 'Failed to load reports.'
        );
      } finally {
        setLoading(false);
      }
    },
    [handleAuthFailure]
  );

  useFocusEffect(
    useCallback(() => {
      fetchReports(selectedRange, appliedCustom);
    }, [fetchReports, selectedRange, appliedCustom])
  );

  const handleSelectChip = (chipKey) => {
    setCustomValidationError('');
    if (chipKey === 'custom') {
      setCustomFrom(appliedCustom.from);
      setCustomTo(appliedCustom.to);
      setCustomSheetVisible(true);
      return;
    }
    setSelectedRange(chipKey);
    fetchReports(chipKey, appliedCustom);
  };

  const handleApplyPreset = (presetKey) => {
    const today = getTodayISTKey();
    let range;
    if (presetKey === 'last7') {
      range = { from: shiftISTDateKey(today, -6), to: today };
    } else if (presetKey === 'last30') {
      range = { from: shiftISTDateKey(today, -29), to: today };
    } else {
      range = getLastMonthISTRange(today);
    }
    setCustomFrom(range.from);
    setCustomTo(range.to);
    setCustomValidationError('');
  };

  const handleApplyCustom = () => {
    if (!customFrom || !customTo) {
      setCustomValidationError('Please select both From and To dates.');
      return;
    }
    if (customFrom > customTo) {
      setCustomValidationError('From date must be on or before To date.');
      return;
    }
    setCustomValidationError('');
    const nextCustom = { from: customFrom, to: customTo };
    setAppliedCustom(nextCustom);
    setSelectedRange('custom');
    setCustomSheetVisible(false);
    fetchReports('custom', nextCustom);
  };

  const handleDateSelected = (dateKey) => {
    if (pickerTarget === 'from') {
      setCustomFrom(dateKey);
    } else if (pickerTarget === 'to') {
      setCustomTo(dateKey);
    }
    setPickerTarget(null);
    setCustomValidationError('');
  };

  const handleDownloadPdf = async () => {
    if (pdfDownloading) return;
    setPdfDownloading(true);
    setPdfStatus(null);
    setPdfError('');
    try {
      let query = `/admin/reports/pdf-link?range=${encodeURIComponent(selectedRange)}`;
      if (selectedRange === 'custom') {
        query += `&from=${encodeURIComponent(appliedCustom.from)}&to=${encodeURIComponent(appliedCustom.to)}`;
      }
      const res = await adminApiGet(query);
      const url = res?.url;
      if (!url || typeof url !== 'string') {
        throw new Error('Missing PDF download link');
      }
      await Linking.openURL(url);
      setPdfStatus('success');
    } catch (e) {
      if (e && (e.status === 401 || e.status === 403)) {
        await handleAuthFailure();
        return;
      }
      console.warn('[AdminReports] PDF download failed:', e);
      setPdfStatus('error');
      const reason = e?.message ? `: ${e.message}` : '. Please try again.';
      setPdfError(`Could not open report PDF${reason}`);
    } finally {
      setPdfDownloading(false);
    }
  };

  const period = reportData?.period || {};
  const summary = reportData?.summary || {};
  const performance = reportData?.performance || {};
  const collection = reportData?.collection || {};
  const changes = reportData?.changes || {};
  const hasPrevious = Boolean(reportData?.previous?.from);
  const outcomes = reportData?.outcomes || {};
  const followUps = Array.isArray(reportData?.followUps) ? reportData.followUps : [];
  const followUpsBooked = reportData?.followUpsBooked ?? 0;
  const trend = reportData?.trend || {};
  const agents = Array.isArray(reportData?.agents) ? reportData.agents : [];
  const promised = reportData?.promised || {};

  const periodLabel =
    period.from && period.to
      ? `${formatShortDate(period.from) || period.from} – ${formatShortDate(period.to) || period.to}`
      : '';
  const relativeUpdated = formatRelativeUpdated(lastFetchedAt, nowMs);

  const outcomeRows = useMemo(() => {
    const rows = [
      { key: 'fullyPaid', label: 'Met - fully paid', count: Number(outcomes.fullyPaid) || 0, color: '#15803D' },
      { key: 'partiallyPaid', label: 'Met - partially paid', count: Number(outcomes.partiallyPaid) || 0, color: '#4ADE80' },
      { key: 'moneyNotPaid', label: 'Met - money not paid', count: Number(outcomes.moneyNotPaid) || 0, color: '#F59E0B' },
    ];
    if ((Number(outcomes.olderForm) || 0) > 0) {
      rows.push({ key: 'olderForm', label: 'Met - older form', count: Number(outcomes.olderForm), color: '#22C55E' });
    }
    rows.push(
      { key: 'notMet', label: 'Customer not met', count: Number(outcomes.notMet) || 0, color: '#94A3B8' },
      { key: 'notVisitedYet', label: 'Not visited yet', count: Number(outcomes.notVisitedYet) || 0, color: '#E2E8F0' }
    );
    return rows;
  }, [outcomes]);

  const outcomeTotal = outcomeRows.reduce((acc, r) => acc + r.count, 0);

  const followUpItems = useMemo(() => {
    const base =
      followUps.length === 4
        ? followUps
        : [1, 2, 3, 4].map((w) => ({ week: w, customers: 0 }));
    return base.map((item, idx) => {
      const wStart = period.from ? shiftISTDateKey(period.from, idx * 7) : '';
      const rawEnd = period.from ? shiftISTDateKey(period.from, idx * 7 + 6) : '';
      const wEnd = period.to && rawEnd && rawEnd > period.to && idx === 3 ? period.to : rawEnd;
      const rangeText =
        wStart && wEnd
          ? `${formatShortCompactDate(wStart)}–${formatShortCompactDate(wEnd)}`
          : '';
      return {
        week: item.week,
        customers: Number(item.customers) || 0,
        rangeText,
      };
    });
  }, [followUps, period.from, period.to]);

  const peakWeek = useMemo(() => {
    let best = null;
    for (const item of followUpItems) {
      if (item.customers > 0 && (!best || item.customers > best.customers)) {
        best = item;
      }
    }
    return best;
  }, [followUpItems]);

  const maxFollowUpCount = Math.max(1, ...followUpItems.map((i) => i.customers));
  const chartCardWidth = Math.max(240, screenWidth - 52);

  return (
    <View style={styles.container}>
      {/* 1. Header */}
      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          activeOpacity={0.75}
          accessibilityLabel="Back to Recovery Head dashboard"
        >
          <Ionicons name="arrow-back" size={20} color="#FFFFFF" />
        </TouchableOpacity>
        <View style={styles.headerTextWrap}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            Reports & Statistics
          </Text>
          <Text style={styles.headerSubtitle} numberOfLines={1}>
            {branchName
              ? `${branchName} · from saved recovery records`
              : 'From saved recovery records'}
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* 2. Filters */}
        <View style={styles.chipsWrap}>
          {FILTER_CHIPS.map((chip) => {
            const active = selectedRange === chip.key;
            return (
              <TouchableOpacity
                key={chip.key}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => handleSelectChip(chip.key)}
                activeOpacity={0.8}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {chip.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.metaRow}>
          <View style={styles.metaTextCol}>
            {periodLabel ? <Text style={styles.periodBanner}>{periodLabel}</Text> : null}
            <Text style={styles.updatedCaption}>
              Customers assigned in this period
              {relativeUpdated ? ` · updated ${relativeUpdated}` : ''}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => fetchReports(selectedRange, appliedCustom)}
            activeOpacity={0.7}
            style={styles.refreshBtn}
            disabled={loading}
          >
            <Ionicons name="refresh" size={14} color="#15803D" />
            <Text style={styles.refreshText}>Refresh</Text>
          </TouchableOpacity>
        </View>

        {loading ? (
          <View style={styles.centerState}>
            <ActivityIndicator size="large" color="#15803D" />
            <Text style={styles.loadingText}>Loading reports...</Text>
          </View>
        ) : error ? (
          <View style={styles.centerState}>
            <Ionicons name="alert-circle-outline" size={42} color="#DC2626" />
            <Text style={styles.errorText}>{error}</Text>
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={() => fetchReports(selectedRange, appliedCustom)}
              activeOpacity={0.8}
            >
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {/* 3. Hero Card */}
            <View style={styles.heroCard}>
              <View style={styles.heroTopRow}>
                <ProgressRing
                  percentage={Math.min(100, Number(collection.collectionRate) || 0)}
                  size={HERO_RING_SIZE}
                  thickness={HERO_RING_THICKNESS}
                  innerSize={HERO_RING_INNER}
                  activeColor="#4ADE80"
                  trackColor="#1E6B3A"
                  bgColor="#14532D"
                  centerTop={
                    <Text style={styles.heroRingPct}>{collection.collectionRate ?? 0}%</Text>
                  }
                  centerBottom={<Text style={styles.heroRingSub}>Collected</Text>}
                />

                <View style={styles.heroMainInfo}>
                  <Text style={styles.heroLabel}>Amount collected</Text>
                  <Text style={styles.heroAmount} numberOfLines={1} adjustsFontSizeToFit>
                    {formatINR(collection.amountCollected ?? 0)}
                  </Text>
                  <Text style={styles.heroSubAmount}>
                    of {formatINR(collection.totalDue ?? 0)} total due
                  </Text>
                  {changes.amountCollectedPercent !== null &&
                  changes.amountCollectedPercent !== undefined ? (
                    <View style={styles.heroChipRow}>
                      <ChangeChip
                        value={changes.amountCollectedPercent}
                        isPercent
                        suffix=" vs prev"
                      />
                    </View>
                  ) : null}
                </View>
              </View>

              <View style={styles.heroDivider} />

              <View style={styles.heroStatsRow}>
                <View style={styles.heroStatItem}>
                  <Text style={styles.heroStatLabel}>Still pending</Text>
                  <Text style={styles.heroStatValue} numberOfLines={1} adjustsFontSizeToFit>
                    {formatINR(collection.pendingAmount ?? 0)}
                  </Text>
                </View>
                <View style={styles.heroStatItem}>
                  <Text style={styles.heroStatLabel}>Promised</Text>
                  <Text style={styles.heroStatValue} numberOfLines={1} adjustsFontSizeToFit>
                    {formatINR(promised.totalAmount ?? 0)}
                  </Text>
                </View>
                <View style={styles.heroStatItem}>
                  <Text style={styles.heroStatLabel}>Avg per visit</Text>
                  <Text style={styles.heroStatValue} numberOfLines={1} adjustsFontSizeToFit>
                    {formatINR(collection.avgPerVisit ?? 0)}
                  </Text>
                </View>
              </View>
            </View>

            {/* 4. Four KPI Tiles (2x2) */}
            <View style={styles.kpiGrid}>
              <View style={styles.kpiTile}>
                <Text style={styles.kpiLabel}>Customers Assigned</Text>
                <View style={styles.kpiBottomRow}>
                  <Text style={styles.kpiValue}>{summary.customersAssigned ?? 0}</Text>
                  {hasPrevious ? <ChangeChip value={changes.customersAssigned} /> : null}
                </View>
              </View>

              <View style={styles.kpiTile}>
                <Text style={styles.kpiLabel}>Customers Visited</Text>
                <View style={styles.kpiBottomRow}>
                  <Text style={[styles.kpiValue, { color: '#15803D' }]}>
                    {summary.customersVisited ?? 0}
                  </Text>
                  {hasPrevious ? <ChangeChip value={changes.customersVisited} /> : null}
                </View>
              </View>

              <View style={styles.kpiTile}>
                <Text style={styles.kpiLabel}>Customers Not Visited</Text>
                <View style={styles.kpiBottomRow}>
                  <Text style={[styles.kpiValue, { color: '#B45309' }]}>
                    {summary.customersNotVisited ?? 0}
                  </Text>
                  {hasPrevious ? (
                    <ChangeChip value={changes.customersNotVisited} invertGood />
                  ) : null}
                </View>
              </View>

              <View style={styles.kpiTile}>
                <Text style={styles.kpiLabel}>Follow-ups Booked</Text>
                <View style={styles.kpiBottomRow}>
                  <Text style={[styles.kpiValue, { color: '#1D4ED8' }]}>{followUpsBooked}</Text>
                  {hasPrevious ? <ChangeChip value={changes.followUpsBooked} /> : null}
                </View>
              </View>
            </View>

            {/* 5. Recovery Performance */}
            <View style={styles.card}>
              <SectionHeader icon="pie-chart-outline" title="Recovery Performance" />
              <View style={styles.cardBody}>
                {(performance.totalAssigned ?? 0) === 0 ? (
                  <View style={styles.emptyBlock}>
                    <Text style={styles.emptyTitle}>No customers assigned in this period</Text>
                    <Text style={styles.emptySub}>Visited: 0 · Not Visited: 0</Text>
                  </View>
                ) : (
                  <View style={styles.donutRow}>
                    <View style={styles.donutCenterBlock}>
                      <ProgressRing
                        percentage={performance.visitPercentage ?? 0}
                        size={DONUT_SIZE}
                        thickness={DONUT_THICKNESS}
                        innerSize={DONUT_INNER}
                        activeColor="#15803D"
                        trackColor="#F59E0B"
                        bgColor="#FFFFFF"
                        centerTop={
                          <Text style={styles.donutPercent}>
                            {performance.visitPercentage ?? 0}%
                          </Text>
                        }
                        centerBottom={<Text style={styles.donutSubLabel}>Visited</Text>}
                      />
                      <Text style={styles.totalAssignedText}>
                        Total assigned: {performance.totalAssigned ?? 0}
                      </Text>
                    </View>

                    <View style={styles.legendCol}>
                      <View style={styles.legendItem}>
                        <View style={[styles.legendDot, { backgroundColor: '#15803D' }]} />
                        <View>
                          <Text style={styles.legendLabel}>Visited</Text>
                          <Text style={styles.legendValue}>{performance.visited ?? 0}</Text>
                        </View>
                      </View>
                      <View style={styles.legendItem}>
                        <View style={[styles.legendDot, { backgroundColor: '#F59E0B' }]} />
                        <View>
                          <Text style={styles.legendLabel}>Not Visited</Text>
                          <Text style={styles.legendValue}>{performance.notVisited ?? 0}</Text>
                        </View>
                      </View>
                    </View>
                  </View>
                )}
              </View>
            </View>

            {/* 6. Visit Outcomes */}
            <View style={styles.card}>
              <SectionHeader icon="layers-outline" title="Visit Outcomes" />
              <View style={styles.cardBody}>
                {outcomeTotal === 0 ? (
                  <View style={styles.emptyBlock}>
                    <Text style={styles.emptyTitle}>No visit outcomes in this period</Text>
                    <Text style={styles.emptySub}>Assigned customers will appear here</Text>
                  </View>
                ) : (
                  <>
                    <View style={styles.stackedBar}>
                      {outcomeRows
                        .filter((r) => r.count > 0)
                        .map((r) => (
                          <View
                            key={r.key}
                            style={{
                              flex: r.count,
                              height: 14,
                              backgroundColor: r.color,
                            }}
                          />
                        ))}
                    </View>
                    <View style={styles.outcomeList}>
                      {outcomeRows.map((r) => (
                        <View key={r.key} style={styles.outcomeRow}>
                          <View style={styles.outcomeLeft}>
                            <View style={[styles.legendDot, { backgroundColor: r.color }]} />
                            <Text style={styles.outcomeLabel}>{r.label}</Text>
                          </View>
                          <Text style={styles.outcomeCount}>{r.count}</Text>
                        </View>
                      ))}
                    </View>
                  </>
                )}
              </View>
            </View>

            {/* 7. Weekly Follow-up Overview */}
            <View style={styles.card}>
              <SectionHeader
                icon="calendar-outline"
                title="Weekly Follow-up Overview"
                rightNode={
                  peakWeek ? (
                    <View style={styles.peakChip}>
                      <Text style={styles.peakChipText}>
                        Peak: W{peakWeek.week} ({peakWeek.customers})
                      </Text>
                    </View>
                  ) : null
                }
              />
              <View style={styles.cardBody}>
                {followUpsBooked === 0 ? (
                  <View style={styles.emptyBlock}>
                    <Text style={styles.emptyTitle}>No follow-ups booked in this period</Text>
                    <Text style={styles.emptySub}>Scheduled customer follow-ups appear by week</Text>
                  </View>
                ) : (
                  <View style={styles.barsRow}>
                    {followUpItems.map((item) => {
                      const isPeak = peakWeek && peakWeek.week === item.week;
                      const barHeight =
                        item.customers > 0
                          ? Math.max(8, Math.round((item.customers / maxFollowUpCount) * BAR_MAX_HEIGHT))
                          : 0;
                      return (
                        <View key={String(item.week)} style={styles.barCol}>
                          <Text style={styles.barCountText}>{item.customers}</Text>
                          <View style={styles.barTrack}>
                            {barHeight > 0 ? (
                              <View
                                style={[
                                  styles.barFill,
                                  {
                                    height: barHeight,
                                    backgroundColor: isPeak ? '#1D4ED8' : '#2563EB',
                                  },
                                ]}
                              />
                            ) : (
                              <View style={styles.barZeroBase} />
                            )}
                          </View>
                          <Text style={styles.barWeekLabel}>Week {item.week}</Text>
                          {item.rangeText ? (
                            <Text style={styles.barDateRange} numberOfLines={1}>
                              {item.rangeText}
                            </Text>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>
            </View>

            {/* 8. Collections Trend */}
            <View style={styles.card}>
              <SectionHeader
                icon="trending-up-outline"
                title="Collections Trend"
                rightNode={
                  <Text style={styles.trendTotalBadge}>{formatINR(trend.total ?? 0)}</Text>
                }
              />
              <View style={styles.cardBody}>
                {!Array.isArray(trend.points) || trend.points.length === 0 ? (
                  <View style={styles.emptyBlock}>
                    <Text style={styles.emptyTitle}>No trend points available</Text>
                  </View>
                ) : (
                  <>
                    {trend.bestPoint ? (
                      <Text style={styles.bestPointText}>
                        Best {trend.granularity === 'week' ? 'week' : 'day'}:{' '}
                        {formatShortDate(trend.bestPoint.date) || trend.bestPoint.date} (
                        {formatINR(trend.bestPoint.amount)})
                      </Text>
                    ) : (
                      <Text style={styles.bestPointMuted}>
                        No collections recorded in this period
                      </Text>
                    )}
                    <TrendLineChart points={trend.points} chartWidth={chartCardWidth} />
                  </>
                )}
              </View>
            </View>

            {/* 9. Top Agents */}
            <View style={styles.card}>
              <SectionHeader icon="people-outline" title="Top Agents" />
              <View style={styles.cardBody}>
                {agents.length === 0 ? (
                  <View style={styles.emptyBlock}>
                    <Text style={styles.emptyTitle}>No agent assignments in this period</Text>
                  </View>
                ) : (
                  <View style={styles.agentsList}>
                    {agents.map((ag, idx) => (
                      <View
                        key={`${ag.employeeId || ag.name || idx}`}
                        style={[styles.agentRow, idx > 0 && styles.agentRowBorder]}
                      >
                        <View style={styles.agentAvatar}>
                          <Text style={styles.agentAvatarText}>{getInitials(ag.name)}</Text>
                        </View>
                        <View style={styles.agentInfo}>
                          <Text style={styles.agentName} numberOfLines={1}>
                            {ag.name || 'Agent'}
                          </Text>
                          <Text style={styles.agentSub} numberOfLines={1}>
                            {ag.employeeId ? `${ag.employeeId} · ` : ''}
                            {ag.visited ?? 0} of {ag.assigned ?? 0} visited
                          </Text>
                        </View>
                        <View style={styles.agentRight}>
                          <Text style={styles.agentAmount}>
                            {formatINR(ag.amountCollected ?? 0)}
                          </Text>
                          <Text style={styles.agentRate}>{ag.visitRate ?? 0}%</Text>
                        </View>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            </View>

            {/* 10. Promised Payments */}
            <View style={styles.card}>
              <SectionHeader icon="cash-outline" title="Promised Payments" />
              <View style={styles.cardBody}>
                <View style={styles.promisedGrid}>
                  <View style={styles.promisedBox}>
                    <Text style={styles.promisedLabel}>Total promised</Text>
                    <Text style={styles.promisedAmount}>
                      {formatINR(promised.totalAmount ?? 0)}
                    </Text>
                    <Text style={styles.promisedCustomers}>
                      {promised.totalCustomers ?? 0} customers
                    </Text>
                  </View>
                  <View style={styles.promisedBox}>
                    <Text style={styles.promisedLabel}>Due this week</Text>
                    <Text style={[styles.promisedAmount, { color: '#15803D' }]}>
                      {formatINR(promised.thisWeekAmount ?? 0)}
                    </Text>
                    <Text style={styles.promisedCustomers}>
                      {promised.thisWeekCustomers ?? 0} customers
                    </Text>
                  </View>
                </View>
              </View>
            </View>

            {/* 11. Download Report (PDF) */}
            <View style={styles.pdfWrap}>
              <TouchableOpacity
                style={[styles.pdfBtn, pdfDownloading && styles.pdfBtnDisabled]}
                onPress={handleDownloadPdf}
                disabled={pdfDownloading}
                activeOpacity={0.85}
              >
                {pdfDownloading ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Ionicons name="document-text-outline" size={18} color="#FFFFFF" />
                )}
                <Text style={styles.pdfBtnText}>
                  {pdfDownloading ? 'Preparing PDF...' : 'Download Report (PDF)'}
                </Text>
              </TouchableOpacity>
              {periodLabel ? (
                <Text style={styles.pdfHelper}>Period: {periodLabel}</Text>
              ) : null}
              {pdfStatus === 'success' ? (
                <Text style={styles.pdfSuccess}>Report PDF opened in browser.</Text>
              ) : null}
              {pdfStatus === 'error' && pdfError ? (
                <Text style={styles.pdfErrorText}>{pdfError}</Text>
              ) : null}
            </View>
          </>
        )}
      </ScrollView>

      {/* Custom Date Range Bottom Sheet */}
      <Modal
        visible={customSheetVisible}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setPickerTarget(null);
          setCustomSheetVisible(false);
        }}
      >
        <View style={styles.sheetBackdrop}>
          <View style={[styles.sheetContainer, { paddingBottom: Math.max(20, insets.bottom + 12) }]}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>Custom Date Range</Text>

            <Text style={styles.sheetSectionLabel}>Quick presets (IST)</Text>
            <View style={styles.presetRow}>
              <TouchableOpacity
                style={styles.presetChip}
                onPress={() => handleApplyPreset('last7')}
              >
                <Text style={styles.presetChipText}>Last 7 days</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.presetChip}
                onPress={() => handleApplyPreset('last30')}
              >
                <Text style={styles.presetChipText}>Last 30 days</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.presetChip}
                onPress={() => handleApplyPreset('lastMonth')}
              >
                <Text style={styles.presetChipText}>Last month</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.customInputsRow}>
              <TouchableOpacity
                style={styles.datePickerBtn}
                onPress={() => setPickerTarget('from')}
                activeOpacity={0.8}
              >
                <Text style={styles.datePickerLabel}>From</Text>
                <View style={styles.datePickerValueRow}>
                  <Ionicons name="calendar-outline" size={15} color="#15803D" />
                  <Text style={styles.datePickerValue}>
                    {formatShortDate(customFrom) || customFrom}
                  </Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.datePickerBtn}
                onPress={() => setPickerTarget('to')}
                activeOpacity={0.8}
              >
                <Text style={styles.datePickerLabel}>To</Text>
                <View style={styles.datePickerValueRow}>
                  <Ionicons name="calendar-outline" size={15} color="#15803D" />
                  <Text style={styles.datePickerValue}>
                    {formatShortDate(customTo) || customTo}
                  </Text>
                </View>
              </TouchableOpacity>
            </View>

            {customValidationError ? (
              <Text style={styles.customErrorText}>{customValidationError}</Text>
            ) : null}

            <View style={styles.sheetActionsRow}>
              <TouchableOpacity
                style={styles.sheetCancelBtn}
                onPress={() => {
                  setPickerTarget(null);
                  setCustomSheetVisible(false);
                }}
              >
                <Text style={styles.sheetCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.sheetApplyBtn} onPress={handleApplyCustom}>
                <Text style={styles.sheetApplyText}>Apply range</Text>
              </TouchableOpacity>
            </View>
          </View>

          <DateCalendar
            visible={Boolean(pickerTarget)}
            selectedDate={pickerTarget === 'from' ? customFrom : customTo}
            onSelect={handleDateSelected}
            onClose={() => setPickerTarget(null)}
            allowPastDates
            title={pickerTarget === 'from' ? 'Select From Date' : 'Select To Date'}
          />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F3F8F4',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#15803D',
    paddingHorizontal: 14,
    paddingBottom: 14,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.18)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTextWrap: {
    flex: 1,
    marginLeft: 12,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  headerSubtitle: {
    fontSize: 12,
    color: '#DCFCE7',
    marginTop: 2,
  },
  scrollContent: {
    padding: 12,
    paddingBottom: 32,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  chipActive: {
    backgroundColor: '#14532D',
    borderColor: '#14532D',
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0F2A1D',
  },
  chipTextActive: {
    color: '#FFFFFF',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
    paddingHorizontal: 2,
  },
  metaTextCol: {
    flex: 1,
  },
  periodBanner: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F2A1D',
  },
  updatedCaption: {
    fontSize: 11,
    color: '#5B6B7F',
    marginTop: 1,
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  refreshText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  centerState: {
    paddingVertical: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  loadingText: {
    marginTop: 10,
    fontSize: 13,
    color: '#5B6B7F',
  },
  errorText: {
    marginTop: 10,
    fontSize: 13,
    color: '#DC2626',
    textAlign: 'center',
    lineHeight: 19,
  },
  retryBtn: {
    marginTop: 14,
    backgroundColor: '#15803D',
    borderRadius: 10,
    paddingHorizontal: 20,
    paddingVertical: 9,
  },
  retryText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  heroCard: {
    backgroundColor: '#14532D',
    borderRadius: 14,
    padding: 16,
    marginBottom: 10,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  heroRingPct: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  heroRingSub: {
    fontSize: 10,
    fontWeight: '600',
    color: '#BBF7D0',
  },
  heroMainInfo: {
    flex: 1,
  },
  heroLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#BBF7D0',
  },
  heroAmount: {
    fontSize: 24,
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: 2,
  },
  heroSubAmount: {
    fontSize: 12,
    color: '#DCFCE7',
    marginTop: 2,
  },
  heroChipRow: {
    flexDirection: 'row',
    marginTop: 6,
  },
  heroDivider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.16)',
    marginVertical: 12,
  },
  heroStatsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  heroStatItem: {
    flex: 1,
  },
  heroStatLabel: {
    fontSize: 11,
    color: '#BBF7D0',
    marginBottom: 2,
  },
  heroStatValue: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  changeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 10,
  },
  changeChipText: {
    fontSize: 11,
    fontWeight: '700',
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  kpiTile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
  },
  kpiLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#5B6B7F',
    marginBottom: 6,
  },
  kpiBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  kpiValue: {
    fontSize: 20,
    fontWeight: '800',
    color: '#0F2A1D',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  sectionHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  cardBody: {
    padding: 14,
  },
  emptyBlock: {
    paddingVertical: 14,
    alignItems: 'center',
  },
  emptyTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0F2A1D',
  },
  emptySub: {
    fontSize: 12,
    color: '#5B6B7F',
    marginTop: 3,
  },
  donutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    gap: 14,
  },
  donutCenterBlock: {
    alignItems: 'center',
  },
  donutPercent: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F2A1D',
  },
  donutSubLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#5B6B7F',
  },
  totalAssignedText: {
    marginTop: 8,
    fontSize: 12,
    fontWeight: '600',
    color: '#5B6B7F',
  },
  legendCol: {
    gap: 12,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  legendDot: {
    width: 11,
    height: 11,
    borderRadius: 6,
  },
  legendLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#5B6B7F',
  },
  legendValue: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F2A1D',
  },
  stackedBar: {
    flexDirection: 'row',
    borderRadius: 7,
    overflow: 'hidden',
    backgroundColor: '#E2E8F0',
    marginBottom: 12,
  },
  outcomeList: {
    gap: 8,
  },
  outcomeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  outcomeLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  outcomeLabel: {
    fontSize: 13,
    color: '#0F2A1D',
    fontWeight: '500',
  },
  outcomeCount: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F2A1D',
  },
  peakChip: {
    backgroundColor: '#DBEAFE',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  peakChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  barsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 8,
  },
  barCol: {
    flex: 1,
    alignItems: 'center',
  },
  barCountText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F2A1D',
    marginBottom: 4,
  },
  barTrack: {
    width: '68%',
    maxWidth: 40,
    height: BAR_MAX_HEIGHT,
    backgroundColor: '#F1F5F9',
    borderRadius: 6,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  barFill: {
    width: '100%',
    borderRadius: 6,
  },
  barZeroBase: {
    width: '100%',
    height: 3,
    backgroundColor: '#CBD5E1',
  },
  barWeekLabel: {
    marginTop: 6,
    fontSize: 11,
    fontWeight: '700',
    color: '#0F2A1D',
  },
  barDateRange: {
    fontSize: 9.5,
    color: '#5B6B7F',
    marginTop: 1,
  },
  trendTotalBadge: {
    fontSize: 13,
    fontWeight: '800',
    color: '#15803D',
  },
  bestPointText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
    marginBottom: 8,
  },
  bestPointMuted: {
    fontSize: 12,
    color: '#5B6B7F',
    marginBottom: 8,
  },
  trendCanvas: {
    position: 'relative',
    width: '100%',
  },
  trendGridLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: '#F1F5F9',
  },
  trendXLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  trendXLabelText: {
    fontSize: 10.5,
    color: '#5B6B7F',
    fontWeight: '600',
  },
  agentsList: {
    gap: 2,
  },
  agentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    gap: 10,
  },
  agentRowBorder: {
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  agentAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#DCFCE7',
    justifyContent: 'center',
    alignItems: 'center',
  },
  agentAvatarText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#14532D',
  },
  agentInfo: {
    flex: 1,
  },
  agentName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F2A1D',
  },
  agentSub: {
    fontSize: 11.5,
    color: '#5B6B7F',
    marginTop: 1,
  },
  agentRight: {
    alignItems: 'flex-end',
  },
  agentAmount: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F2A1D',
  },
  agentRate: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#15803D',
    marginTop: 1,
  },
  promisedGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  promisedBox: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
  },
  promisedLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#5B6B7F',
  },
  promisedAmount: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F2A1D',
    marginTop: 4,
  },
  promisedCustomers: {
    fontSize: 11.5,
    color: '#5B6B7F',
    marginTop: 2,
  },
  pdfWrap: {
    marginTop: 4,
    marginBottom: 8,
    alignItems: 'center',
  },
  pdfBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#15803D',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  pdfBtnDisabled: {
    opacity: 0.65,
  },
  pdfBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  pdfHelper: {
    marginTop: 6,
    fontSize: 11.5,
    color: '#5B6B7F',
  },
  pdfSuccess: {
    marginTop: 4,
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
  },
  pdfErrorText: {
    marginTop: 4,
    fontSize: 12,
    fontWeight: '600',
    color: '#DC2626',
    textAlign: 'center',
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  sheetContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
    alignSelf: 'center',
    marginBottom: 12,
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F2A1D',
    marginBottom: 12,
  },
  sheetSectionLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#5B6B7F',
    marginBottom: 6,
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  presetChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  presetChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
  },
  customInputsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  datePickerBtn: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  datePickerLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: '#5B6B7F',
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  datePickerValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  datePickerValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F2A1D',
  },
  customErrorText: {
    marginTop: 8,
    fontSize: 12,
    color: '#DC2626',
    fontWeight: '500',
  },
  sheetActionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  sheetCancelBtn: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingVertical: 12,
    alignItems: 'center',
  },
  sheetCancelText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F2A1D',
  },
  sheetApplyBtn: {
    flex: 1,
    borderRadius: 10,
    backgroundColor: '#15803D',
    paddingVertical: 12,
    alignItems: 'center',
  },
  sheetApplyText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
