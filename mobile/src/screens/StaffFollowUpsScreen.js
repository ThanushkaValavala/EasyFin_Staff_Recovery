import { useCallback, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
  Linking,
  Alert,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { apiGet } from '../api';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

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

function formatDayMonth(dateKey) {
  if (!dateKey || typeof dateKey !== 'string') return '-';
  const parts = dateKey.split('-');
  if (parts.length !== 3) return dateKey;
  const m = parseInt(parts[1], 10);
  const d = parseInt(parts[2], 10);
  if (!Number.isInteger(m) || !Number.isInteger(d) || m < 1 || m > 12) return dateKey;
  return `${d} ${MONTHS[m - 1]}`;
}

function getTypePillConfig(item) {
  if (item.type === 'promised') {
    return {
      bg: '#ECFDF3',
      text: '#15803D',
      label: `Customer promised ${formatINR(item.promisedAmount)}`,
      actionVerb: 'promised for',
    };
  }
  if (item.type === 'mentioned') {
    return {
      bg: '#EFF6FF',
      text: '#1D4ED8',
      label: 'Customer mentioned a date',
      actionVerb: 'mentioned',
    };
  }
  return {
    bg: '#FFF7E6',
    text: '#92400E',
    label: 'Revisit · customer not met',
    actionVerb: 'you set',
  };
}

function getDuePillConfig(item) {
  const days = Number(item.daysFromToday);
  if (Number.isFinite(days) && days < 0) {
    const absDays = Math.abs(days);
    return {
      bg: '#FEF2F2',
      text: '#B91C1C',
      label: `${absDays} ${absDays === 1 ? 'day' : 'days'} overdue`,
    };
  }
  if (days === 0) {
    return {
      bg: '#FFF7E6',
      text: '#92400E',
      label: 'Today',
    };
  }
  return {
    bg: '#ECFDF3',
    text: '#15803D',
    label: `Due ${formatDayMonth(item.followUpDate)}`,
  };
}

export default function StaffFollowUpsScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({ overdue: 0, dueToday: 0, thisWeek: 0, upcoming: 0, total: 0 });
  const [activeTab, setActiveTab] = useState('today');
  const userPickedTabRef = useRef(false);
  const hasLoadedRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async ({ isRefresh = false } = {}) => {
    if (!isRefresh && !hasLoadedRef.current) setLoading(true);
    setError('');
    try {
      const res = await apiGet('/tasks/follow-ups');
      const nextCounts = res?.counts || { overdue: 0, dueToday: 0, thisWeek: 0, upcoming: 0, total: 0 };
      const nextItems = Array.isArray(res?.items) ? res.items : [];
      setCounts(nextCounts);
      setItems(nextItems);
      hasLoadedRef.current = true;
      if (!userPickedTabRef.current) {
        setActiveTab(nextCounts.overdue > 0 ? 'overdue' : 'today');
      }
    } catch (e) {
      setError(
        e?.isNetworkError || e?.message === 'Network request failed'
          ? 'Could not reach the server. Please check your connection and try again.'
          : e?.message || 'Failed to load follow-ups.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const filteredItems = useMemo(() => {
    if (activeTab === 'overdue') return items.filter((it) => it.daysFromToday < 0);
    if (activeTab === 'today') return items.filter((it) => it.daysFromToday === 0);
    return items.filter((it) => it.daysFromToday > 0);
  }, [items, activeTab]);

  const handleSelectTab = (tab) => {
    userPickedTabRef.current = true;
    setActiveTab(tab);
  };

  const handleCall = async (mobileNo) => {
    const cleaned = String(mobileNo || '').trim();
    if (!cleaned) return;
    try {
      await Linking.openURL(`tel:${cleaned}`);
    } catch (err) {
      Alert.alert('Unable to Call', err?.message || 'Could not open the phone dialer.');
    }
  };

  const emptyMessage =
    activeTab === 'overdue'
      ? 'No overdue follow-ups'
      : activeTab === 'today'
        ? 'No follow-ups due today'
        : 'No upcoming follow-ups';

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          activeOpacity={0.75}
          accessibilityLabel="Back"
        >
          <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
        </TouchableOpacity>
        <View style={styles.headerTextWrap}>
          <Text style={styles.headerTitle}>Follow-ups</Text>
          <Text style={styles.headerSub}>Customers waiting for your next visit or payment</Text>
        </View>
      </View>

      <View style={styles.segmentsWrap}>
        <TouchableOpacity
          style={[styles.segmentBtn, activeTab === 'overdue' && styles.segmentBtnActive]}
          onPress={() => handleSelectTab('overdue')}
          activeOpacity={0.8}
        >
          <Text style={[styles.segmentText, activeTab === 'overdue' && styles.segmentTextActive]}>
            Overdue · {counts.overdue}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.segmentBtn, activeTab === 'today' && styles.segmentBtnActive]}
          onPress={() => handleSelectTab('today')}
          activeOpacity={0.8}
        >
          <Text style={[styles.segmentText, activeTab === 'today' && styles.segmentTextActive]}>
            Today · {counts.dueToday}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.segmentBtn, activeTab === 'upcoming' && styles.segmentBtnActive]}
          onPress={() => handleSelectTab('upcoming')}
          activeOpacity={0.8}
        >
          <Text style={[styles.segmentText, activeTab === 'upcoming' && styles.segmentTextActive]}>
            Upcoming · {counts.upcoming}
          </Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#15803D" />
          <Text style={styles.loadingText}>Loading follow-ups...</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={44} color="#B91C1C" />
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => load()}
            activeOpacity={0.85}
          >
            <Text style={styles.retryBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 20) + 16 },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                load({ isRefresh: true });
              }}
              colors={['#15803D']}
            />
          }
        >
          {filteredItems.length === 0 ? (
            <View style={styles.emptyCard}>
              <Ionicons name="calendar-clear-outline" size={36} color="#5B6B7F" />
              <Text style={styles.emptyText}>{emptyMessage}</Text>
            </View>
          ) : (
            filteredItems.map((item) => {
              const typePill = getTypePillConfig(item);
              const duePill = getDuePillConfig(item);
              const hasPhone = Boolean(item.mobileNo && String(item.mobileNo).trim());
              const hasAssignment = Boolean(item.assignmentId);
              const weekLabel = item.weekNumber != null ? `Week ${item.weekNumber}` : 'Week -';

              return (
                <View key={`${item.loanId}-${item.assignmentId || 'na'}`} style={styles.card}>
                  <View style={styles.pillsRow}>
                    <View style={[styles.pill, { backgroundColor: typePill.bg }]}>
                      <Text style={[styles.pillText, { color: typePill.text }]}>{typePill.label}</Text>
                    </View>
                    <View style={[styles.pill, { backgroundColor: duePill.bg }]}>
                      <Text style={[styles.pillText, { color: duePill.text }]}>{duePill.label}</Text>
                    </View>
                  </View>

                  <Text style={styles.customerName}>{item.customerName || '-'}</Text>
                  <Text style={styles.metaText}>
                    Loan {item.memberId || '-'} · {weekLabel} · {typePill.actionVerb}{' '}
                    {formatDayMonth(item.followUpDate)}
                  </Text>

                  <View style={styles.actionsRow}>
                    <TouchableOpacity
                      style={[styles.callBtn, !hasPhone && styles.btnDisabled]}
                      onPress={() => handleCall(item.mobileNo)}
                      disabled={!hasPhone}
                      activeOpacity={0.85}
                    >
                      <Ionicons
                        name="call-outline"
                        size={17}
                        color={hasPhone ? '#14532D' : '#5B6B7F'}
                        style={{ marginRight: 6 }}
                      />
                      <Text style={[styles.callBtnText, !hasPhone && styles.btnTextDisabled]}>
                        Call
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[styles.openBtn, !hasAssignment && styles.openBtnDisabled]}
                      onPress={() =>
                        navigation.navigate('StaffAdminTaskDetails', {
                          assignmentId: item.assignmentId,
                        })
                      }
                      disabled={!hasAssignment}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.openBtnText}>Open task</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F3F8F4',
  },
  header: {
    backgroundColor: '#15803D',
    paddingHorizontal: 16,
    paddingBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  backBtn: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.16)',
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  headerTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  headerSub: {
    fontSize: 13,
    color: '#ECFDF3',
    marginTop: 2,
  },
  segmentsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 8,
  },
  segmentBtn: {
    flexGrow: 1,
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E1EBE4',
    justifyContent: 'center',
    alignItems: 'center',
  },
  segmentBtnActive: {
    backgroundColor: '#14532D',
    borderColor: '#14532D',
  },
  segmentText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F2A1D',
    textAlign: 'center',
  },
  segmentTextActive: {
    color: '#FFFFFF',
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    color: '#5B6B7F',
    fontWeight: '600',
  },
  errorText: {
    marginTop: 12,
    fontSize: 14,
    color: '#0F2A1D',
    textAlign: 'center',
    marginBottom: 16,
  },
  retryBtn: {
    backgroundColor: '#14532D',
    paddingHorizontal: 20,
    minHeight: 44,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    gap: 12,
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E1EBE4',
    padding: 28,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  emptyText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#5B6B7F',
    textAlign: 'center',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E1EBE4',
    padding: 16,
  },
  pillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    flexShrink: 1,
  },
  pillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  customerName: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F2A1D',
    marginBottom: 4,
  },
  metaText: {
    fontSize: 13,
    fontWeight: '500',
    color: '#5B6B7F',
    marginBottom: 14,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  callBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#14532D',
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  callBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#14532D',
  },
  btnDisabled: {
    borderColor: '#CBD5E1',
    backgroundColor: '#F1F5F9',
  },
  btnTextDisabled: {
    color: '#5B6B7F',
  },
  openBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: '#14532D',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  openBtnDisabled: {
    backgroundColor: '#94A3B8',
  },
  openBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
