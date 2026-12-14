import { useCallback, useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  FlatList,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { adminApiGet } from '../api';
import AssignmentHistoryView from '../components/AssignmentHistoryView';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatDateTime(value) {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  const dd = String(d.getDate()).padStart(2, '0');
  const mmm = MONTHS[d.getMonth()];
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${dd} ${mmm} ${yyyy} ${hh}:${mm}`;
}

export default function AdminAssignTasksScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const [activeTab, setActiveTab] = useState('assign'); // 'assign' | 'history'
  const [searchQuery, setSearchQuery] = useState('');

  const [customers, setCustomers] = useState([]);
  const [loadingCustomers, setLoadingCustomers] = useState(true);
  const [customersError, setCustomersError] = useState('');

  const [history, setHistory] = useState([]);
  const [unassignedCustomers, setUnassignedCustomers] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState('');

  const [refreshing, setRefreshing] = useState(false);

  const handleAuthError = useCallback(async () => {
    await SecureStore.deleteItemAsync('adminToken');
    await SecureStore.deleteItemAsync('adminData');
    navigation.reset({ index: 0, routes: [{ name: 'Entry' }] });
  }, [navigation]);

  const loadCustomers = useCallback(async () => {
    setCustomersError('');
    try {
      const res = await adminApiGet('/admin/assign-tasks/customers');
      setCustomers(Array.isArray(res?.customers) ? res.customers : []);
    } catch (e) {
      if (e.status === 401 || e.status === 403) {
        await handleAuthError();
        return;
      }
      setCustomersError(
        e.isNetworkError || e.message === 'Network request failed'
          ? 'Unable to reach the server. Please check your connection and try again.'
          : e.message || 'Failed to load customers.'
      );
    } finally {
      setLoadingCustomers(false);
      setRefreshing(false);
    }
  }, [handleAuthError]);

  const loadHistory = useCallback(async () => {
    setHistoryError('');
    try {
      const res = await adminApiGet('/admin/assign-tasks/history');
      setHistory(Array.isArray(res?.assignments) ? res.assignments : []);
      setUnassignedCustomers(Array.isArray(res?.unassignedCustomers) ? res.unassignedCustomers : []);
    } catch (e) {
      if (e.status === 401 || e.status === 403) {
        await handleAuthError();
        return;
      }
      setHistoryError(
        e.isNetworkError || e.message === 'Network request failed'
          ? 'Unable to reach the server. Please check your connection and try again.'
          : e.message || 'Failed to load assignment history.'
      );
    } finally {
      setLoadingHistory(false);
      setRefreshing(false);
    }
  }, [handleAuthError]);

  useFocusEffect(
    useCallback(() => {
      if (activeTab === 'assign') {
        loadCustomers();
      } else {
        loadHistory();
      }
    }, [activeTab, loadCustomers, loadHistory])
  );

  const handleSwitchTab = (tab) => {
    if (tab === activeTab) return;
    setActiveTab(tab);
    if (tab === 'assign') {
      if (customers.length === 0) setLoadingCustomers(true);
      loadCustomers();
    } else {
      if (history.length === 0) setLoadingHistory(true);
      loadHistory();
    }
  };

  const handleRefresh = () => {
    setRefreshing(true);
    if (activeTab === 'assign') {
      loadCustomers();
    } else {
      loadHistory();
    }
  };

  const handleRetry = () => {
    if (activeTab === 'assign') {
      setLoadingCustomers(true);
      loadCustomers();
    } else {
      setLoadingHistory(true);
      loadHistory();
    }
  };

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) => {
      const name = String(c.name || '').toLowerCase();
      const memberId = String(c.memberId || '').toLowerCase();
      return name.includes(q) || memberId.includes(q);
    });
  }, [customers, searchQuery]);

  const filteredHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return history;
    return history.filter((item) => {
      const custName = String(item.customerName || '').toLowerCase();
      const memberId = String(item.memberId || '').toLowerCase();
      const staffName = String(item.staffName || '').toLowerCase();
      const empId = String(item.employeeId || '').toLowerCase();
      return (
        custName.includes(q) ||
        memberId.includes(q) ||
        staffName.includes(q) ||
        empId.includes(q)
      );
    });
  }, [history, searchQuery]);

  const renderCustomerItem = ({ item }) => (
    <View style={styles.card}>
      <View style={styles.cardTopRow}>
        <View style={styles.avatarCircle}>
          <Ionicons name="person" size={20} color="#7C3AED" />
        </View>

        <View style={styles.verticalDivider} />

        <View style={styles.infoCol}>
          <Text style={styles.customerName} numberOfLines={2}>
            {item.name || '-'}
          </Text>
          <Text style={styles.loanIdText} numberOfLines={1}>
            Loan ID: {item.memberId || '-'}
          </Text>
          <View style={styles.locationRow}>
            <Ionicons name="location-outline" size={13} color="#64748B" style={{ marginRight: 4 }} />
            <Text style={styles.locationText} numberOfLines={2}>
              {item.location || '-'}
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.cardFooter}>
        <TouchableOpacity
          style={styles.viewDetailsBtn}
          onPress={() =>
            navigation.navigate('AdminAssignCustomer', {
              loanId: item._id,
              customerName: item.name || '',
              memberId: item.memberId || '',
            })
          }
          activeOpacity={0.8}
          accessibilityLabel="View Details"
        >
          <Ionicons name="eye-outline" size={16} color="#2563EB" style={{ marginRight: 6 }} />
          <Text style={styles.viewDetailsText}>View Details</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const renderHistoryItem = ({ item }) => (
    <View style={styles.card}>
      <View style={styles.historyHeaderRow}>
        <View style={{ flex: 1, marginRight: 8 }}>
          <Text style={styles.customerName} numberOfLines={1}>
            {item.customerName || '-'}
          </Text>
          <Text style={styles.loanIdText} numberOfLines={1}>
            Loan ID: {item.memberId || '-'}
          </Text>
        </View>
        <View style={styles.badgeGroup}>
          {item.weekNumber ? (
            <View style={styles.weekBadge}>
              <Text style={styles.weekBadgeText}>Week {item.weekNumber}</Text>
            </View>
          ) : null}
          <View
            style={[
              styles.statusBadge,
              item.status === 'Completed' && styles.statusBadgeCompleted,
            ]}
          >
            <Text
              style={[
                styles.statusText,
                item.status === 'Completed' && styles.statusTextCompleted,
              ]}
            >
              {item.status || 'Assigned'}
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.metaRow}>
        <Text style={styles.metaLabel}>Agent</Text>
        <Text style={styles.metaValue}>
          {item.staffName || '-'} ({item.employeeId || '-'})
        </Text>
      </View>
      <View style={styles.metaRow}>
        <Text style={styles.metaLabel}>Assigned On</Text>
        <Text style={styles.metaValue}>{formatDateTime(item.assignedAt)}</Text>
      </View>
      <View style={styles.metaRow}>
        <Text style={styles.metaLabel}>Assigned By</Text>
        <Text style={styles.metaValue}>{item.assignedByName || '-'}</Text>
      </View>
    </View>
  );

  const isLoading = activeTab === 'assign' ? loadingCustomers : loadingHistory;
  const activeError = activeTab === 'assign' ? customersError : historyError;
  const activeData = activeTab === 'assign' ? filteredCustomers : filteredHistory;

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          activeOpacity={0.75}
          accessibilityLabel="Back to dashboard"
        >
          <Ionicons name="arrow-back" size={22} color="#0F172A" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Assign Tasks</Text>
        <View style={styles.headerSpacer} />
      </View>

      {/* Top Two Buttons: Assign Tasks | Assignment History */}
      <View style={styles.topTabsContainer}>
        <TouchableOpacity
          style={[styles.topTabBtn, activeTab === 'assign' && styles.topTabBtnActive]}
          onPress={() => handleSwitchTab('assign')}
          activeOpacity={0.8}
          accessibilityLabel="Assign Tasks"
        >
          <Ionicons
            name="person-add-outline"
            size={16}
            color={activeTab === 'assign' ? '#FFFFFF' : '#2563EB'}
            style={{ marginRight: 6 }}
          />
          <Text
            style={[styles.topTabText, activeTab === 'assign' && styles.topTabTextActive]}
            numberOfLines={1}
          >
            Assign Tasks
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.topTabBtn, activeTab === 'history' && styles.topTabBtnActive]}
          onPress={() => handleSwitchTab('history')}
          activeOpacity={0.8}
          accessibilityLabel="Assignment History"
        >
          <Ionicons
            name="time-outline"
            size={16}
            color={activeTab === 'history' ? '#FFFFFF' : '#2563EB'}
            style={{ marginRight: 6 }}
          />
          <Text
            style={[styles.topTabText, activeTab === 'history' && styles.topTabTextActive]}
            numberOfLines={1}
          >
            Assignment History
          </Text>
        </TouchableOpacity>
      </View>

      {/* Search / Filter Bar */}
      <View style={styles.searchWrapper}>
        <Ionicons name="search-outline" size={18} color="#64748B" style={{ marginRight: 8 }} />
        <TextInput
          style={styles.searchInput}
          placeholder={
            activeTab === 'assign'
              ? 'Search by customer name or Loan ID'
              : 'Search by customer, Loan ID, or agent'
          }
          placeholderTextColor="#94A3B8"
          value={searchQuery}
          onChangeText={setSearchQuery}
          autoCapitalize="none"
          autoCorrect={false}
        />
        {searchQuery ? (
          <TouchableOpacity onPress={() => setSearchQuery('')} hitSlop={8}>
            <Ionicons name="close-circle" size={18} color="#94A3B8" />
          </TouchableOpacity>
        ) : null}
      </View>

      {activeTab === 'history' ? (
        <AssignmentHistoryView
          assignments={history}
          unassignedCustomers={unassignedCustomers}
          searchQuery={searchQuery}
          loading={loadingHistory}
          error={historyError}
          refreshing={refreshing}
          onRefresh={handleRefresh}
          onRetry={handleRetry}
        />
      ) : isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563EB" />
          <Text style={styles.loadingText}>Loading customers...</Text>
        </View>
      ) : activeError ? (
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={44} color="#DC2626" />
          <Text style={styles.errorText}>{activeError}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={handleRetry} activeOpacity={0.8}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={activeData}
          keyExtractor={(item) => String(item._id)}
          renderItem={renderCustomerItem}
          contentContainerStyle={[
            styles.listContent,
            activeData.length === 0 && styles.emptyListContent,
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              colors={['#2563EB']}
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Ionicons name="folder-open-outline" size={44} color="#94A3B8" />
              <Text style={styles.emptyText}>
                {searchQuery.trim() ? 'No matching customers found' : 'No customers found'}
              </Text>
            </View>
          }
        />
      )}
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
    paddingHorizontal: 16,
    paddingBottom: 12,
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
  topTabsContainer: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
    backgroundColor: '#F1F5F9',
  },
  topTabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  topTabBtnActive: {
    backgroundColor: '#2563EB',
    borderColor: '#2563EB',
  },
  topTabText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#2563EB',
  },
  topTabTextActive: {
    color: '#FFFFFF',
  },
  searchWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    marginHorizontal: 16,
    marginTop: 4,
    marginBottom: 8,
    paddingHorizontal: 12,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
    paddingVertical: 0,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    color: '#64748B',
  },
  errorText: {
    marginTop: 12,
    fontSize: 14,
    color: '#DC2626',
    textAlign: 'center',
    lineHeight: 20,
  },
  retryBtn: {
    marginTop: 16,
    backgroundColor: '#2563EB',
    borderRadius: 10,
    paddingHorizontal: 22,
    paddingVertical: 10,
  },
  retryText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 28,
  },
  emptyListContent: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 40,
  },
  emptyText: {
    marginTop: 12,
    fontSize: 15,
    fontWeight: '600',
    color: '#64748B',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatarCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#F5F3FF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  verticalDivider: {
    width: 1,
    height: 36,
    backgroundColor: '#E2E8F0',
    marginHorizontal: 12,
  },
  infoCol: {
    flex: 1,
  },
  customerName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  loanIdText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    marginTop: 2,
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 4,
  },
  locationText: {
    flex: 1,
    fontSize: 12,
    color: '#64748B',
  },
  cardFooter: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  viewDetailsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    paddingVertical: 9,
  },
  viewDetailsText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#2563EB',
  },
  historyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  badgeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  weekBadge: {
    backgroundColor: '#F5F3FF',
    borderWidth: 1,
    borderColor: '#DDD6FE',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  weekBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#7C3AED',
  },
  statusBadge: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  statusBadgeCompleted: {
    backgroundColor: '#F0FDF4',
    borderColor: '#BBF7D0',
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#2563EB',
  },
  statusTextCompleted: {
    color: '#16A34A',
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    marginTop: 4,
  },
  metaLabel: {
    fontSize: 12,
    color: '#64748B',
  },
  metaValue: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0F172A',
    flexShrink: 1,
    textAlign: 'right',
    marginLeft: 12,
  },
});
