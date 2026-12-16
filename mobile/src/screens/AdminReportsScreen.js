import { useCallback, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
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
  { key: 'custom', label: 'Custom Date Range' },
];

const DONUT_SIZE = 136;
const DONUT_THICKNESS = 20;
const DONUT_INNER = DONUT_SIZE - DONUT_THICKNESS * 2;
const BAR_MAX_HEIGHT = 110;

function formatINR(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '₹0';
  const isNegative = num < 0;
  const abs = Math.abs(num);
  const parts = abs.toFixed(abs % 1 === 0 ? 0 : 2).split('.');
  let intPart = parts[0];
  const decPart = parts[1] ? `.${parts[1]}` : '';

  if (intPart.length > 3) {
    const lastThree = intPart.slice(-3);
    const otherDigits = intPart.slice(0, -3);
    intPart = otherDigits.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + lastThree;
  }

  return `${isNegative ? '-' : ''}₹${intPart}${decPart}`;
}

function SectionHeader({ icon, title }) {
  return (
    <View style={styles.sectionHeader}>
      <Ionicons name={icon} size={17} color="#15803D" />
      <Text style={styles.sectionTitle}>{title}</Text>
    </View>
  );
}

function DonutChart({ visited, notVisited, totalAssigned, visitPercentage }) {
  const hasData = totalAssigned > 0;
  const pct = hasData ? Math.max(0, Math.min(100, Number(visitPercentage) || 0)) : 0;
  const angle = (pct / 100) * 360;
  const rightDeg = Math.min(angle, 180) - 180;
  const leftDeg = angle > 180 ? angle - 360 : -180;

  return (
    <View style={styles.donutWrap}>
      <View style={styles.donutRow}>
        <View style={styles.donutCenterBlock}>
          <View
            style={[
              styles.donutRingBase,
              { backgroundColor: hasData ? '#FCA5A5' : '#E2E8F0' },
            ]}
          >
            {/* Right half (0% - 50%) */}
            <View style={styles.halfRightWrap}>
              {hasData && pct > 0 ? (
                <View
                  style={[
                    styles.rotatorRight,
                    { transform: [{ rotate: `${rightDeg}deg` }] },
                  ]}
                >
                  <View style={styles.greenHalfRight} />
                </View>
              ) : null}
            </View>

            {/* Left half (50% - 100%) */}
            <View style={styles.halfLeftWrap}>
              {hasData && pct > 50 ? (
                <View
                  style={[
                    styles.rotatorLeft,
                    { transform: [{ rotate: `${leftDeg}deg` }] },
                  ]}
                >
                  <View style={styles.greenHalfLeft} />
                </View>
              ) : null}
            </View>

            {/* Center hole */}
            <View style={styles.donutHole}>
              <Text style={styles.donutPercent}>{pct}%</Text>
              <Text style={styles.donutSubLabel}>Visited</Text>
            </View>
          </View>
          <Text style={styles.totalAssignedText}>Total assigned: {totalAssigned}</Text>
        </View>

        <View style={styles.legendCol}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: '#16A34A' }]} />
            <View style={styles.legendTextWrap}>
              <Text style={styles.legendLabel}>Visited</Text>
              <Text style={styles.legendValue}>{visited}</Text>
            </View>
          </View>
          <View style={styles.legendItem}>
            <View
              style={[
                styles.legendDot,
                { backgroundColor: hasData ? '#FCA5A5' : '#CBD5E1' },
              ]}
            />
            <View style={styles.legendTextWrap}>
              <Text style={styles.legendLabel}>Not Visited</Text>
              <Text style={styles.legendValue}>{notVisited}</Text>
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

function WeeklyBarChart({ followUps }) {
  const items = Array.isArray(followUps) && followUps.length === 4
    ? followUps
    : [1, 2, 3, 4].map((w) => ({ week: w, customers: 0 }));

  const maxCount = Math.max(
    1,
    ...items.map((it) => (Number.isFinite(Number(it?.customers)) ? Number(it.customers) : 0))
  );

  return (
    <View style={styles.barChartWrap}>
      <View style={styles.barsRow}>
        {items.map((item) => {
          const count = Number.isFinite(Number(item?.customers)) ? Number(item.customers) : 0;
          const barHeight = count > 0 ? Math.max(8, Math.round((count / maxCount) * BAR_MAX_HEIGHT)) : 0;

          return (
            <View key={String(item.week)} style={styles.barCol}>
              <Text style={styles.barCountText}>{count}</Text>
              <View style={styles.barTrack}>
                {barHeight > 0 ? (
                  <View style={[styles.barFill, { height: barHeight }]} />
                ) : (
                  <View style={styles.barZeroBase} />
                )}
              </View>
              <Text style={styles.barWeekLabel}>Week {item.week}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

export default function AdminReportsScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const todayKey = getTodayISTKey();

  const [selectedRange, setSelectedRange] = useState('today');
  const [customFrom, setCustomFrom] = useState(todayKey);
  const [customTo, setCustomTo] = useState(todayKey);
  const [appliedCustom, setAppliedCustom] = useState({ from: todayKey, to: todayKey });
  const [pickerTarget, setPickerTarget] = useState(null); // 'from' | 'to' | null
  const [customValidationError, setCustomValidationError] = useState('');

  const [reportData, setReportData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchReports = useCallback(
    async (range, customDates) => {
      setLoading(true);
      setError('');
      try {
        let query = `/admin/reports?range=${encodeURIComponent(range)}`;
        if (range === 'custom') {
          query += `&from=${encodeURIComponent(customDates.from)}&to=${encodeURIComponent(customDates.to)}`;
        }
        const res = await adminApiGet(query);
        setReportData(res || null);
      } catch (e) {
        if (e.status === 401 || e.status === 403) {
          await SecureStore.deleteItemAsync('adminToken');
          await SecureStore.deleteItemAsync('adminData');
          navigation.reset({ index: 0, routes: [{ name: 'Entry' }] });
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
    [navigation]
  );

  useFocusEffect(
    useCallback(() => {
      fetchReports(selectedRange, appliedCustom);
    }, [fetchReports, selectedRange, appliedCustom])
  );

  const handleSelectChip = (chipKey) => {
    setCustomValidationError('');
    setSelectedRange(chipKey);
    if (chipKey !== 'custom') {
      fetchReports(chipKey, appliedCustom);
    }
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

  const summary = reportData?.summary || {};
  const performance = reportData?.performance || {};
  const followUps = reportData?.followUps || [];
  const period = reportData?.period || {};

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          activeOpacity={0.75}
          accessibilityLabel="Back to admin dashboard"
        >
          <Ionicons name="arrow-back" size={22} color="#020617" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Reports & Statistics</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Filter Chips */}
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

        {/* Custom Date Range Picker Row */}
        {selectedRange === 'custom' ? (
          <View style={styles.customCard}>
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

              <TouchableOpacity
                style={styles.applyBtn}
                onPress={handleApplyCustom}
                activeOpacity={0.85}
              >
                <Text style={styles.applyBtnText}>Apply</Text>
              </TouchableOpacity>
            </View>
            {customValidationError ? (
              <Text style={styles.customErrorText}>{customValidationError}</Text>
            ) : null}
          </View>
        ) : null}

        {period.from && period.to && !loading && !error ? (
          <Text style={styles.periodBanner}>
            Period: {formatShortDate(period.from) || period.from} – {formatShortDate(period.to) || period.to}
          </Text>
        ) : null}

        {loading ? (
          <View style={styles.centerState}>
            <ActivityIndicator size="large" color="#16A34A" />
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
            {/* Section A: Overall Recovery Summary */}
            <View style={styles.card}>
              <SectionHeader icon="stats-chart" title="Overall Recovery Summary" />
              <View style={styles.summaryGrid}>
                <View style={styles.summaryTile}>
                  <Text style={styles.summaryValue}>{summary.customersAssigned ?? 0}</Text>
                  <Text style={styles.summaryLabel}>Customers Assigned</Text>
                </View>
                <View style={styles.summaryTile}>
                  <Text style={[styles.summaryValue, styles.greenValue]}>
                    {summary.customersVisited ?? 0}
                  </Text>
                  <Text style={styles.summaryLabel}>Customers Visited</Text>
                </View>
                <View style={styles.summaryTile}>
                  <Text style={[styles.summaryValue, styles.redValue]}>
                    {summary.customersNotVisited ?? 0}
                  </Text>
                  <Text style={styles.summaryLabel}>Customers Not Visited</Text>
                </View>
                <View style={styles.summaryTile}>
                  <Text style={[styles.summaryValue, styles.greenValue]}>
                    {formatINR(summary.amountCollected ?? 0)}
                  </Text>
                  <Text style={styles.summaryLabel}>Amount Collected</Text>
                </View>
              </View>
            </View>

            {/* Section B: Recovery Performance */}
            <View style={styles.card}>
              <SectionHeader icon="pie-chart-outline" title="Recovery Performance" />
              <DonutChart
                visited={performance.visited ?? 0}
                notVisited={performance.notVisited ?? 0}
                totalAssigned={performance.totalAssigned ?? 0}
                visitPercentage={performance.visitPercentage ?? 0}
              />
            </View>

            {/* Section C: Weekly Follow-up Overview */}
            <View style={styles.card}>
              <SectionHeader icon="calendar-outline" title="Weekly Follow-up Overview" />
              <WeeklyBarChart followUps={followUps} />
            </View>

            <Text style={styles.footerCaption}>
              Customers assigned in the selected period
            </Text>
          </>
        )}
      </ScrollView>

      <DateCalendar
        visible={Boolean(pickerTarget)}
        selectedDate={pickerTarget === 'from' ? customFrom : customTo}
        onSelect={handleDateSelected}
        onClose={() => setPickerTarget(null)}
        allowPastDates
        title={pickerTarget === 'from' ? 'Select From Date' : 'Select To Date'}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F1F5F9',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    flex: 1,
    fontSize: 19,
    fontWeight: '700',
    color: '#0F172A',
    marginLeft: 12,
  },
  headerSpacer: {
    width: 38,
  },
  scrollContent: {
    padding: 12,
    paddingBottom: 28,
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
    backgroundColor: '#16A34A',
    borderColor: '#16A34A',
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
  },
  chipTextActive: {
    color: '#FFFFFF',
  },
  customCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
    marginBottom: 10,
  },
  customInputsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  datePickerBtn: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  datePickerLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: '#64748B',
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  datePickerValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  datePickerValue: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  applyBtn: {
    backgroundColor: '#16A34A',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
    justifyContent: 'center',
    alignItems: 'center',
  },
  applyBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  customErrorText: {
    marginTop: 6,
    fontSize: 12,
    color: '#DC2626',
    fontWeight: '500',
  },
  periodBanner: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    marginBottom: 8,
    marginLeft: 2,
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
    color: '#64748B',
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
    backgroundColor: '#16A34A',
    borderRadius: 10,
    paddingHorizontal: 20,
    paddingVertical: 9,
  },
  retryText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 4,
    elevation: 1,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  sectionTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    color: '#16A34A',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  summaryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 8,
    gap: 8,
  },
  summaryTile: {
    width: '48.5%',
    flexGrow: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 12,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  summaryValue: {
    fontSize: 19,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 3,
  },
  greenValue: {
    color: '#16A34A',
  },
  redValue: {
    color: '#DC2626',
  },
  summaryLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
    textAlign: 'center',
  },
  donutWrap: {
    padding: 14,
  },
  donutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    gap: 16,
  },
  donutCenterBlock: {
    alignItems: 'center',
  },
  donutRingBase: {
    width: DONUT_SIZE,
    height: DONUT_SIZE,
    borderRadius: DONUT_SIZE / 2,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  halfRightWrap: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: DONUT_SIZE / 2,
    height: DONUT_SIZE,
    overflow: 'hidden',
  },
  rotatorRight: {
    position: 'absolute',
    top: 0,
    left: -(DONUT_SIZE / 2),
    width: DONUT_SIZE,
    height: DONUT_SIZE,
  },
  greenHalfRight: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: DONUT_SIZE / 2,
    height: DONUT_SIZE,
    backgroundColor: '#16A34A',
  },
  halfLeftWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: DONUT_SIZE / 2,
    height: DONUT_SIZE,
    overflow: 'hidden',
  },
  rotatorLeft: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: DONUT_SIZE,
    height: DONUT_SIZE,
  },
  greenHalfLeft: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: DONUT_SIZE / 2,
    height: DONUT_SIZE,
    backgroundColor: '#16A34A',
  },
  donutHole: {
    width: DONUT_INNER,
    height: DONUT_INNER,
    borderRadius: DONUT_INNER / 2,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  donutPercent: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  donutSubLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
  },
  totalAssignedText: {
    marginTop: 8,
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  legendCol: {
    gap: 12,
    justifyContent: 'center',
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  legendDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  legendTextWrap: {
    justifyContent: 'center',
  },
  legendLabel: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
  },
  legendValue: {
    fontSize: 15,
    color: '#0F172A',
    fontWeight: '800',
  },
  barChartWrap: {
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 12,
  },
  barsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 10,
  },
  barCol: {
    flex: 1,
    alignItems: 'center',
  },
  barCountText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 4,
  },
  barTrack: {
    width: '68%',
    maxWidth: 42,
    height: BAR_MAX_HEIGHT,
    backgroundColor: '#F1F5F9',
    borderRadius: 6,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  barFill: {
    width: '100%',
    backgroundColor: '#16A34A',
    borderTopLeftRadius: 6,
    borderTopRightRadius: 6,
  },
  barZeroBase: {
    width: '100%',
    height: 2,
    backgroundColor: '#CBD5E1',
  },
  barWeekLabel: {
    marginTop: 6,
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  footerCaption: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 2,
    marginBottom: 8,
  },
});
