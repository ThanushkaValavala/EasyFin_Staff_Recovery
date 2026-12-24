import { useCallback, useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { adminApiGet } from '../api';

export default function AdminDashboardScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const [admin, setAdmin] = useState(null);
  const [overdueCount, setOverdueCount] = useState(0);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const cached = await SecureStore.getItemAsync('adminData');
      if (cached) {
        setAdmin(JSON.parse(cached));
      }

      try {
        const res = await adminApiGet('/admin/me');
        if (res && res.admin) {
          setAdmin(res.admin);
          await SecureStore.setItemAsync('adminData', JSON.stringify(res.admin));
        }
      } catch (e) {
        if (e.status === 401 || e.status === 403) {
          await SecureStore.deleteItemAsync('adminToken');
          await SecureStore.deleteItemAsync('adminData');
          navigation.reset({ index: 0, routes: [{ name: 'Entry' }] });
          return;
        }
      }

      try {
        const fuRes = await adminApiGet('/admin/follow-ups?summaryOnly=1');
        if (fuRes && fuRes.success && fuRes.counts) {
          setOverdueCount(Number(fuRes.counts.overdue) || 0);
        } else {
          setOverdueCount(0);
        }
      } catch (_) {
        setOverdueCount(0);
      }
    } finally {
      setLoading(false);
    }
  }, [navigation]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const handleLogout = async () => {
    try {
      await SecureStore.deleteItemAsync('adminToken');
      await SecureStore.deleteItemAsync('adminData');
    } catch (_) {
      // Still reset to Entry even if storage clearing fails
    } finally {
      navigation.reset({ index: 0, routes: [{ name: 'Entry' }] });
    }
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#2563EB" />
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ padding: 20, paddingTop: insets.top + 16, paddingBottom: 40 }}
    >
      {/* Header */}
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.portalLabel}>RECOVERY HEAD PORTAL</Text>
          <Text style={styles.branchName}>{admin?.branch || 'Branch'}</Text>
          {admin?.name ? <Text style={styles.adminSub}>{admin.name}</Text> : null}
        </View>
        <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout} activeOpacity={0.8}>
          <Ionicons name="log-out-outline" size={18} color="#DC2626" style={{ marginRight: 6 }} />
          <Text style={styles.logoutText}>Logout</Text>
        </TouchableOpacity>
      </View>

      {/* Card 1: Assign Tasks */}
      <TouchableOpacity
        style={styles.card}
        onPress={() => navigation.navigate('AdminAssignTasks')}
        activeOpacity={0.85}
      >
        <View style={styles.cardHeader}>
          <View style={[styles.iconBg, { backgroundColor: '#EFF6FF' }]}>
            <Ionicons name="person-add-outline" size={26} color="#2563EB" />
          </View>
          <View style={styles.cardBody}>
            <Text style={styles.cardTitle}>Assign Tasks</Text>
            <Text style={styles.cardSub}>Assign branch customer tasks to field agents</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color="#64748B" />
        </View>
      </TouchableOpacity>

      {/* Card 2: View Recovery Tasks */}
      <TouchableOpacity
        style={styles.card}
        onPress={() => navigation.navigate('AdminRecoveryTasks')}
        activeOpacity={0.85}
      >
        <View style={styles.cardHeader}>
          <View style={[styles.iconBg, { backgroundColor: '#F5F3FF' }]}>
            <Ionicons name="list-outline" size={26} color="#7C3AED" />
          </View>
          <View style={styles.cardBody}>
            <Text style={styles.cardTitle}>View Recovery Tasks</Text>
            <Text style={styles.cardSub}>View branch customer loans & details</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color="#64748B" />
        </View>
      </TouchableOpacity>

      {/* Card 3: Reports */}
      <TouchableOpacity
        style={styles.card}
        onPress={() => navigation.navigate('AdminReports')}
        activeOpacity={0.85}
      >
        <View style={styles.cardHeader}>
          <View style={[styles.iconBg, { backgroundColor: '#F0FDF4' }]}>
            <Ionicons name="bar-chart-outline" size={26} color="#16A34A" />
          </View>
          <View style={styles.cardBody}>
            <Text style={styles.cardTitle}>Reports</Text>
            <Text style={styles.cardSub}>View branch recovery statistics & follow-ups</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color="#64748B" />
        </View>
      </TouchableOpacity>

      {/* Card 4: Follow-ups */}
      <TouchableOpacity
        style={styles.card}
        onPress={() => navigation.navigate('AdminFollowUps')}
        activeOpacity={0.85}
      >
        <View style={styles.cardHeader}>
          <View style={[styles.iconBg, { backgroundColor: '#ECFDF3' }]}>
            <Ionicons name="calendar-outline" size={26} color="#15803D" />
          </View>
          <View style={styles.cardBody}>
            <View style={styles.followUpTitleRow}>
              <Text style={styles.cardTitle}>Follow-ups</Text>
              {overdueCount > 0 ? (
                <View style={styles.overdueBadge}>
                  <Text style={styles.overdueBadgeText}>{overdueCount}</Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.cardSub}>Track overdue, today & weekly follow-ups</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color="#64748B" />
        </View>
      </TouchableOpacity>

      {/* Card 5: Recovery Register */}
      <TouchableOpacity
        style={styles.card}
        onPress={() => navigation.navigate('AdminRecoveryRegister')}
        activeOpacity={0.85}
      >
        <View style={styles.cardHeader}>
          <View style={[styles.iconBg, { backgroundColor: '#F0FDF4' }]}>
            <MaterialCommunityIcons name="file-excel-outline" size={26} color="#15803D" />
          </View>
          <View style={styles.cardBody}>
            <Text style={styles.cardTitle}>Recovery Register</Text>
            <Text style={styles.cardSub}>Download branch recovery register Excel</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color="#64748B" />
        </View>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F1F5F9',
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  portalLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#2563EB',
    letterSpacing: 1,
    marginBottom: 2,
  },
  branchName: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F172A',
  },
  adminSub: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 2,
  },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  logoutText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#DC2626',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 20,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBg: {
    width: 54,
    height: 54,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 16,
  },
  cardBody: {
    flex: 1,
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 6,
  },
  cardSub: {
    fontSize: 13,
    color: '#64748B',
  },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  followUpTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  overdueBadge: {
    backgroundColor: '#B91C1C',
    borderRadius: 999,
    minWidth: 22,
    height: 22,
    paddingHorizontal: 7,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 6,
  },
  overdueBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
});
