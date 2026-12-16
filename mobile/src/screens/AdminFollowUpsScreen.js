import { useCallback, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
  Modal,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { adminApiGet } from '../api';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const FILTER_CHIPS = [
  { key: 'all', label: 'All' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
];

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
      label: `Promised ${formatINR(item.promisedAmount)}`,
    };
  }
  if (item.type === 'mentioned') {
    return {
      bg: '#EFF6FF',
      text: '#1D4ED8',
      label: 'Customer mentioned',
    };
  }
  return {
    bg: '#FFF7E6',
    text: '#92400E',
    label: 'Revisit · not met',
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

export default function AdminFollowUpsScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const [branchName, setBranchName] = useState('Branch');
  const [filter, setFilter] = useState('all');
  const [selectedAgent, setSelectedAgent] = useState(null);
  const [agentModalVisible, setAgentModalVisible] = useState(false);

  const [counts, setCounts] = useState({ overdue: 0, dueToday: 0, thisWeek: 0, upcoming: 0, total: 0 });
  const [agents, setAgents] = useState([]);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(
    async ({ targetFilter = filter, targetAgent = selectedAgent, isRefresh = false } = {}) => {
      if (!isRefresh) setLoading(true);
      setError('');
      try {
        const cached = await SecureStore.getItemAsync('adminData');
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed?.branch) setBranchName(parsed.branch);
        }

        const params = [`filter=${encodeURIComponent(targetFilter)}`];
        if (targetAgent?.staffId) {
          params.push(`agent=${encodeURIComponent(targetAgent.staffId)}`);
        }
        const res = await adminApiGet(`/admin/follow-ups?${params.join('&')}`);
        setCounts(res?.counts || { overdue: 0, dueToday: 0, thisWeek: 0, upcoming: 0, total: 0 });
        setAgents(Array.isArray(res?.agents) ? res.agents : []);
        setItems(Array.isArray(res?.items) ? res.items : []);
      } catch (e) {
        if (e?.status === 401 || e?.status === 403) {
          await SecureStore.deleteItemAsync('adminToken');
          await SecureStore.deleteItemAsync('adminData');
          navigation.reset({ index: 0, routes: [{ name: 'Entry' }] });
          return;
        }
        setError(
          e?.isNetworkError || e?.message === 'Network request failed'
            ? 'Could not reach the server. Please check your connection and try again.'
            : e?.message || 'Failed to load follow-ups.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [filter, selectedAgent, navigation]
  );

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const handleSelectFilter = (nextFilter) => {
    setFilter(nextFilter);
    load({ targetFilter: nextFilter, targetAgent: selectedAgent });
  };

  const handleSelectAgent = (agentObj) => {
    setAgentModalVisible(false);
    setSelectedAgent(agentObj);
    load({ targetFilter: filter, targetAgent: agentObj });
  };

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
          <Text style={styles.headerSub}>{branchName} · every agent</Text>
        </View>
      </View>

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
        {/* Summary tiles */}
        <View style={styles.tilesRow}>
          <View style={[styles.summaryTile, styles.tileOverdue]}>
            <Text style={[styles.tileCount, { color: '#B91C1C' }]}>{counts.overdue}</Text>
            <Text style={[styles.tileLabel, { color: '#B91C1C' }]}>Overdue</Text>
          </View>
          <View style={[styles.summaryTile, styles.tileToday]}>
            <Text style={[styles.tileCount, { color: '#92400E' }]}>{counts.dueToday}</Text>
            <Text style={[styles.tileLabel, { color: '#92400E' }]}>Due today</Text>
          </View>
          <View style={[styles.summaryTile, styles.tileWeek]}>
            <Text style={[styles.tileCount, { color: '#15803D' }]}>{counts.thisWeek}</Text>
            <Text style={[styles.tileLabel, { color: '#15803D' }]}>This week</Text>
          </View>
        </View>

        {/* Filter chips */}
        <View style={styles.chipsWrap}>
          {FILTER_CHIPS.map((chip) => {
            const active = filter === chip.key;
            return (
              <TouchableOpacity
                key={chip.key}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => handleSelectFilter(chip.key)}
                activeOpacity={0.8}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{chip.label}</Text>
              </TouchableOpacity>
            );
          })}

          <TouchableOpacity
            style={[styles.chip, styles.agentChip, selectedAgent && styles.chipActive]}
            onPress={() => setAgentModalVisible(true)}
            activeOpacity={0.8}
          >
            <Text
              style={[styles.chipText, selectedAgent && styles.chipTextActive]}
              numberOfLines={1}
            >
              {selectedAgent ? selectedAgent.name : 'All agents'}
            </Text>
            <Ionicons
              name="chevron-down"
              size={15}
              color={selectedAgent ? '#FFFFFF' : '#0F2A1D'}
              style={{ marginLeft: 4 }}
            />
          </TouchableOpacity>
        </View>

        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#15803D" />
            <Text style={styles.loadingText}>Loading follow-ups...</Text>
          </View>
        ) : error ? (
          <View style={styles.centerBox}>
            <Ionicons name="alert-circle-outline" size={40} color="#B91C1C" />
            <Text style={styles.errorText}>{error}</Text>
            <TouchableOpacity style={styles.retryBtn} onPress={() => load()} activeOpacity={0.85}>
              <Text style={styles.retryBtnText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : items.length === 0 ? (
          <View style={styles.centerBox}>
            <Ionicons name="calendar-clear-outline" size={36} color="#5B6B7F" />
            <Text style={styles.emptyText}>No follow-ups right now</Text>
          </View>
        ) : (
          items.map((item) => {
            const typePill = getTypePillConfig(item);
            const duePill = getDuePillConfig(item);
            const weekLabel = item.weekNumber != null ? `Week ${item.weekNumber}` : 'Week -';
            const agentLabel = item.agent?.employeeId
              ? `${item.agent.name} - ${item.agent.employeeId}`
              : item.agent?.name || '-';
            const canAssign = Boolean(item.assign?.canAssign);

            return (
              <View key={item.loanId} style={styles.card}>
                <View style={styles.pillsRow}>
                  <View style={[styles.pill, { backgroundColor: duePill.bg }]}>
                    <Text style={[styles.pillText, { color: duePill.text }]}>{duePill.label}</Text>
                  </View>
                  <View style={[styles.pill, { backgroundColor: typePill.bg }]}>
                    <Text style={[styles.pillText, { color: typePill.text }]}>{typePill.label}</Text>
                  </View>
                </View>

                <Text style={styles.customerName}>{item.customerName || '-'}</Text>
                <Text style={styles.metaText}>
                  Loan {item.memberId || '-'} · {weekLabel} · due {formatDayMonth(item.followUpDate)}
                </Text>
                <Text style={styles.agentText}>Agent: {agentLabel}</Text>

                {canAssign ? (
                  <TouchableOpacity
                    style={styles.assignBtn}
                    onPress={() =>
                      navigation.navigate('AdminAssignCustomer', {
                        loanId: item.loanId,
                        customerName: item.customerName || '',
                        memberId: item.memberId || '',
                      })
                    }
                    activeOpacity={0.85}
                  >
                    <Text style={styles.assignBtnText}>Assign next week</Text>
                  </TouchableOpacity>
                ) : (
                  <View style={styles.assignDisabledBtn}>
                    <Text style={styles.assignDisabledText}>
                      {item.assign?.blockedReason || 'Assignment unavailable'}
                    </Text>
                  </View>
                )}
              </View>
            );
          })
        )}
      </ScrollView>

      {/* Agent Picker Modal */}
      <Modal
        visible={agentModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setAgentModalVisible(false)}
      >
        <TouchableOpacity
          style={styles.modalBackdrop}
          activeOpacity={1}
          onPress={() => setAgentModalVisible(false)}
        >
          <View style={styles.modalSheet} onStartShouldSetResponder={() => true}>
            <Text style={styles.modalTitle}>Filter by agent</Text>
            <ScrollView style={{ maxHeight: 320 }}>
              <TouchableOpacity
                style={[styles.agentOption, !selectedAgent && styles.agentOptionActive]}
                onPress={() => handleSelectAgent(null)}
                activeOpacity={0.8}
              >
                <Text
                  style={[styles.agentOptionText, !selectedAgent && styles.agentOptionTextActive]}
                >
                  All agents
                </Text>
              </TouchableOpacity>
              {agents.map((ag) => {
                const isSelected = selectedAgent?.staffId === ag.staffId;
                return (
                  <TouchableOpacity
                    key={ag.staffId}
                    style={[styles.agentOption, isSelected && styles.agentOptionActive]}
                    onPress={() => handleSelectAgent(ag)}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.agentOptionText,
                        isSelected && styles.agentOptionTextActive,
                      ]}
                    >
                      {ag.name}
                      {ag.employeeId ? ` (${ag.employeeId})` : ''}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </TouchableOpacity>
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
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    gap: 12,
  },
  tilesRow: {
    flexDirection: 'row',
    gap: 8,
  },
  summaryTile: {
    flex: 1,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: 'center',
    borderWidth: 1,
  },
  tileOverdue: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  tileToday: {
    backgroundColor: '#FFF7E6',
    borderColor: '#FDE68A',
  },
  tileWeek: {
    backgroundColor: '#ECFDF3',
    borderColor: '#BBF7D0',
  },
  tileCount: {
    fontSize: 20,
    fontWeight: '800',
  },
  tileLabel: {
    fontSize: 12,
    fontWeight: '700',
    marginTop: 2,
    textAlign: 'center',
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E1EBE4',
    justifyContent: 'center',
    alignItems: 'center',
    flexDirection: 'row',
  },
  agentChip: {
    maxWidth: '100%',
  },
  chipActive: {
    backgroundColor: '#14532D',
    borderColor: '#14532D',
  },
  chipText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F2A1D',
  },
  chipTextActive: {
    color: '#FFFFFF',
  },
  centerBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E1EBE4',
    padding: 28,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: {
    fontSize: 14,
    color: '#5B6B7F',
    fontWeight: '600',
  },
  errorText: {
    fontSize: 14,
    color: '#0F2A1D',
    textAlign: 'center',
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
    marginBottom: 4,
  },
  agentText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#5B6B7F',
    marginBottom: 14,
  },
  assignBtn: {
    width: '100%',
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: '#14532D',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 14,
  },
  assignBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  assignDisabledBtn: {
    width: '100%',
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  assignDisabledText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
    textAlign: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 42, 29, 0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E1EBE4',
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F2A1D',
    marginBottom: 12,
  },
  agentOption: {
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    justifyContent: 'center',
  },
  agentOptionActive: {
    backgroundColor: '#ECFDF3',
  },
  agentOptionText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F2A1D',
  },
  agentOptionTextActive: {
    color: '#15803D',
    fontWeight: '800',
  },
});
