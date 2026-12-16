import { useCallback, useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ScrollView,
  RefreshControl, ActivityIndicator,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { apiGet } from '../api';
import { syncPendingSessions } from '../utils/offlineStore';

export default function DashboardScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const [staff, setStaff] = useState(null);
  const [tasksList, setTasksList] = useState([]);
  const [followUpCounts, setFollowUpCounts] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const s = await SecureStore.getItemAsync('staff');
      if (s) setStaff(JSON.parse(s));

      // Fetch live profile with stats
      try {
        const profRes = await apiGet('/agent/profile');
        if (profRes && profRes.staff) {
          setStaff(profRes.staff);
          await SecureStore.setItemAsync('staff', JSON.stringify(profRes.staff));
        }
      } catch (pe) {
        console.warn('[Dashboard] Profile fetch error:', pe.message);
      }

      // Fetch tasks list and count
      try {
        const data = await apiGet('/tasks/assigned');
        if (data && data.tasks) {
          setTasksList(data.tasks);
        }
      } catch (e) {
        console.warn('[Dashboard] /tasks/assigned fetch error:', e.message);
        try {
          const fallback = await apiGet('/assignments');
          if (fallback && fallback.cases) setTasksList(fallback.cases);
        } catch (_) {}
      }

      // Fetch follow-up summary counts silently (never block or crash dashboard)
      try {
        const fuRes = await apiGet('/tasks/follow-ups?summaryOnly=1');
        if (fuRes && fuRes.success && fuRes.counts) {
          setFollowUpCounts(fuRes.counts);
        } else {
          setFollowUpCounts(null);
        }
      } catch (_) {
        setFollowUpCounts(null);
      }

      // Trigger background sync of any pending offline recoveries
      syncPendingSessions().catch(() => {});
    } catch (e) {
      setError(
        e.isNetworkError || e.message === 'Network request failed'
          ? 'Cannot reach the server. Showing cached data.'
          : e.message
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#2563EB" />
        <Text style={styles.loadingText}>Connecting to server...</Text>
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ padding: 20, paddingTop: insets.top + 12, paddingBottom: 60 }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => { setRefreshing(true); load(); }}
          colors={['#2563EB']}
        />
      }
    >
      {/* Header */}
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.greeting}>Welcome back,</Text>
          <Text style={styles.name}>{staff ? staff.name : 'Recovery Agent'}</Text>
          <Text style={styles.phoneSub}>{staff?.phone || ''}</Text>
        </View>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{staff?.name?.charAt(0)?.toUpperCase() || 'A'}</Text>
        </View>
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Ionicons name="alert-circle-outline" size={18} color="#DC2626" style={{ marginRight: 6 }} />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      {followUpCounts && (followUpCounts.overdue + followUpCounts.dueToday) > 0 ? (
        <View style={styles.followUpBanner}>
          <View style={styles.followUpBannerLeft}>
            <View style={styles.followUpBannerIcon}>
              <Ionicons name="notifications" size={20} color="#92400E" />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.followUpBannerTitle}>
                {followUpCounts.overdue + followUpCounts.dueToday}{' '}
                {followUpCounts.overdue + followUpCounts.dueToday === 1
                  ? 'follow-up needs'
                  : 'follow-ups need'}{' '}
                you
              </Text>
              <Text style={styles.followUpBannerSub}>
                {followUpCounts.overdue} overdue · {followUpCounts.dueToday} due today
              </Text>
            </View>
          </View>
          <TouchableOpacity
            style={styles.followUpBannerBtn}
            onPress={() => navigation.navigate('FollowUps')}
            activeOpacity={0.85}
          >
            <Text style={styles.followUpBannerBtnText}>View</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* ═════════════════════════════════════════════════════════════════════ */}
      {/* CARD 1: TASKS (CLICKABLE → GOES TO TASKS SCREEN)                     */}
      {/* ═════════════════════════════════════════════════════════════════════ */}
      <TouchableOpacity
        style={[styles.card, styles.cardTasks]}
        onPress={() => navigation.navigate('Tasks')}
        activeOpacity={0.88}
      >
        <View style={styles.cardHeader}>
          <View style={styles.cardTitleRow}>
            <View style={[styles.iconBg, { backgroundColor: '#F5F3FF' }]}>
              <Ionicons name="checkbox" size={26} color="#7C3AED" />
            </View>
            <View style={{ marginLeft: 14, flex: 1, minWidth: 0 }}>
              <Text style={styles.cardTitle}>Tasks</Text>
              <Text style={styles.cardSub}>Customer recovery cases, location filters & completions</Text>
            </View>
          </View>
          <View style={{ flexShrink: 0 }}>
            <View style={[styles.actionIconBg, { backgroundColor: '#EDE9FE' }]}>
              <Ionicons name="arrow-forward" size={20} color="#7C3AED" />
            </View>
          </View>
        </View>

        <View style={styles.tasksSummaryRow}>
          <View style={styles.tasksSummaryPill}>
            <Ionicons name="clipboard" size={13} color="#7C3AED" style={{ marginRight: 5 }} />
            <Text style={styles.tasksSummaryPillText}>
              {tasksList.length} Assigned Task{tasksList.length === 1 ? '' : 's'}
            </Text>
          </View>
          <Text style={styles.openTasksLink}>View Tasks Module →</Text>
        </View>
      </TouchableOpacity>

      {/* ═════════════════════════════════════════════════════════════════════ */}
      {/* CARD 2: FOLLOW-UPS (IN SLOT WHERE START RECOVERY WAS REMOVED)         */}
      {/* ═════════════════════════════════════════════════════════════════════ */}
      <TouchableOpacity
        style={[styles.card, styles.cardFollowUps]}
        onPress={() => navigation.navigate('FollowUps')}
        activeOpacity={0.88}
      >
        <View style={styles.cardHeader}>
          <View style={styles.cardTitleRow}>
            <View style={[styles.iconBg, { backgroundColor: '#ECFDF3' }]}>
              <Ionicons name="calendar-outline" size={26} color="#15803D" />
            </View>
            <View style={{ marginLeft: 14, flex: 1, minWidth: 0 }}>
              <View style={styles.followUpTitleRow}>
                <Text style={styles.cardTitle}>Follow-ups</Text>
                {followUpCounts && (followUpCounts.overdue + followUpCounts.dueToday) > 0 ? (
                  <View style={styles.followUpBadge}>
                    <Text style={styles.followUpBadgeText}>
                      {followUpCounts.overdue + followUpCounts.dueToday}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text style={styles.cardSub}>Scheduled revisits & promised payments</Text>
            </View>
          </View>
          <View style={{ flexShrink: 0 }}>
            <View style={[styles.actionIconBg, { backgroundColor: '#ECFDF3' }]}>
              <Ionicons name="arrow-forward" size={20} color="#15803D" />
            </View>
          </View>
        </View>
      </TouchableOpacity>

      {/* ═════════════════════════════════════════════════════════════════════ */}
      {/* CARD 3: PROFILE (CLICKABLE - REPLACES OLD HISTORY CARD)               */}
      {/* ═════════════════════════════════════════════════════════════════════ */}
      <TouchableOpacity
        style={[styles.card, styles.cardProfile]}
        onPress={() => navigation.navigate('Profile')}
        activeOpacity={0.88}
      >
        <View style={styles.cardHeader}>
          <View style={styles.cardTitleRow}>
            <View style={[styles.iconBg, { backgroundColor: '#F5F3FF' }]}>
              <Ionicons name="person" size={26} color="#7C3AED" />
            </View>
            <View style={{ marginLeft: 14, flex: 1, minWidth: 0 }}>
              <Text style={styles.cardTitle}>Profile & History</Text>
              <Text style={styles.cardSub}>Agent identity, details & completed recovery history</Text>
            </View>
          </View>
          <View style={{ flexShrink: 0 }}>
            <View style={[styles.actionIconBg, { backgroundColor: '#EDE9FE' }]}>
              <Ionicons name="arrow-forward" size={20} color="#7C3AED" />
            </View>
          </View>
        </View>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#F8FAFC' },
  loadingText: { marginTop: 12, fontSize: 14, color: '#64748B', fontWeight: '500' },
  headerRow: {
    flexDirection: 'row', justifyContent: 'space-between',
    alignItems: 'center', marginBottom: 24,
  },
  greeting: { fontSize: 13, color: '#64748B', fontWeight: '500' },
  name: { fontSize: 22, fontWeight: '800', color: '#0F172A', letterSpacing: -0.5 },
  phoneSub: { fontSize: 12, color: '#2563EB', fontWeight: '600', marginTop: 2 },
  avatar: {
    width: 48, height: 48, borderRadius: 24,
    backgroundColor: '#EFF6FF', justifyContent: 'center', alignItems: 'center',
    borderWidth: 2, borderColor: '#BFDBFE',
  },
  avatarText: { fontSize: 20, fontWeight: '800', color: '#2563EB' },
  errorBox: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#FEF2F2', padding: 12, borderRadius: 10,
    marginBottom: 16, borderWidth: 1, borderColor: '#FCA5A5',
  },
  errorText: { color: '#DC2626', fontSize: 13, fontWeight: '500', flex: 1 },
  card: {
    backgroundColor: '#FFFFFF', borderRadius: 18, padding: 18,
    marginBottom: 16, borderWidth: 1, borderColor: '#E2E8F0',
    shadowColor: '#0F172A', shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05, shadowRadius: 10, elevation: 3,
  },
  cardTasks: { borderTopWidth: 4, borderTopColor: '#7C3AED' },
  cardFollowUps: { borderTopWidth: 4, borderTopColor: '#15803D' },
  cardAssigned: { borderTopWidth: 4, borderTopColor: '#2563EB' },
  cardStart: { borderTopWidth: 4, borderTopColor: '#059669' },
  cardProfile: { borderTopWidth: 4, borderTopColor: '#7C3AED' },
  followUpBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFF7E6',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 16,
    padding: 14,
    marginBottom: 16,
    gap: 10,
  },
  followUpBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
    gap: 10,
  },
  followUpBannerIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#FEF3C7',
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  followUpBannerTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#92400E',
  },
  followUpBannerSub: {
    fontSize: 12,
    fontWeight: '600',
    color: '#92400E',
    marginTop: 2,
  },
  followUpBannerBtn: {
    backgroundColor: '#92400E',
    borderRadius: 10,
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  followUpBannerBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  followUpTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  followUpBadge: {
    backgroundColor: '#B91C1C',
    borderRadius: 999,
    minWidth: 22,
    height: 22,
    paddingHorizontal: 7,
    justifyContent: 'center',
    alignItems: 'center',
  },
  followUpBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  tasksSummaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9'
  },
  tasksSummaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F5F3FF',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8
  },
  tasksSummaryPillText: { fontSize: 12, fontWeight: '700', color: '#7C3AED' },
  openTasksLink: { fontSize: 12, fontWeight: '700', color: '#7C3AED' },
  cardHeader: {
    flexDirection: 'row', justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  iconBg: {
    width: 48, height: 48, borderRadius: 12,
    justifyContent: 'center', alignItems: 'center',
  },
  actionIconBg: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: '#D1FAE5', justifyContent: 'center', alignItems: 'center',
    marginLeft: 8,
  },
  cardTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  cardSub: { fontSize: 12, color: '#64748B', fontWeight: '500', marginTop: 2 },
  badgeViewOnly: {
    backgroundColor: '#F1F5F9', paddingHorizontal: 8, paddingVertical: 4,
    borderRadius: 6, borderWidth: 1, borderColor: '#CBD5E1',
  },
  badgeViewOnlyText: { fontSize: 10, fontWeight: '800', color: '#475569', letterSpacing: 0.5 },
  emptyState: {
    alignItems: 'center', paddingVertical: 24,
  },
  emptyStateText: { marginTop: 8, fontSize: 13, color: '#64748B', fontWeight: '500' },
  assignmentsList: { marginTop: 14 },
  taskItem: {
    backgroundColor: '#F8FAFC', borderRadius: 12, padding: 14,
    marginBottom: 10, borderWidth: 1, borderColor: '#E2E8F0',
  },
  taskItemHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginBottom: 6,
  },
  customerName: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  statusPill: {
    backgroundColor: '#DBEAFE', paddingHorizontal: 8, paddingVertical: 2,
    borderRadius: 6,
  },
  statusText: { fontSize: 10, fontWeight: '700', color: '#1D4ED8' },
  taskDetailRow: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  detailIcon: { marginRight: 6 },
  detailText: { fontSize: 12, color: '#475569', fontWeight: '500' },
  addressText: { fontSize: 11, color: '#64748B', flex: 1 },
  financialRow: {
    flexDirection: 'row', justifyContent: 'space-between',
    backgroundColor: '#FFFFFF', borderRadius: 8, padding: 10,
    marginTop: 8, borderWidth: 1, borderColor: '#E2E8F0',
  },
  financialCol: { alignItems: 'center' },
  financialLabel: { fontSize: 10, color: '#64748B', fontWeight: '600', textTransform: 'uppercase' },
  financialValue: { fontSize: 13, fontWeight: '700', color: '#0F172A', marginTop: 2 },
});
