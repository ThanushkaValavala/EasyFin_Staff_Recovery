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

export default function AdminAssignCustomerScreen({ navigation, route }) {
  const insets = useSafeAreaInsets();
  const { loanId, customerName = '', memberId = '' } = route.params || {};

  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [showAgents, setShowAgents] = useState(false);
  const [agents, setAgents] = useState([]);
  const [agentsLoading, setAgentsLoading] = useState(false);
  const [agentsError, setAgentsError] = useState('');
  const [agentsMessage, setAgentsMessage] = useState('');

  const handleAuthError = useCallback(async () => {
    await SecureStore.deleteItemAsync('adminToken');
    await SecureStore.deleteItemAsync('adminData');
    navigation.reset({ index: 0, routes: [{ name: 'Entry' }] });
  }, [navigation]);

  const loadSummary = useCallback(async () => {
    setError('');
    try {
      const res = await adminApiGet(`/admin/assign-tasks/${loanId}/summary`);
      setSummary(res);
    } catch (e) {
      if (e.status === 401 || e.status === 403) {
        await handleAuthError();
        return;
      }
      setError(
        e.isNetworkError || e.message === 'Network request failed'
          ? 'Unable to reach the server. Please check your connection and try again.'
          : e.message || 'Failed to load assignment summary.'
      );
    } finally {
      setLoading(false);
    }
  }, [loanId, handleAuthError]);

  const loadAgents = useCallback(async () => {
    setAgentsError('');
    setAgentsLoading(true);
    try {
      const res = await adminApiGet(`/admin/assign-tasks/${loanId}/available-agents`);
      setAgents(Array.isArray(res?.agents) ? res.agents : []);
      setAgentsMessage(typeof res?.message === 'string' ? res.message : '');
    } catch (e) {
      if (e.status === 401 || e.status === 403) {
        await handleAuthError();
        return;
      }
      setAgentsError(
        e.isNetworkError || e.message === 'Network request failed'
          ? 'Unable to reach the server. Please check your connection and try again.'
          : e.message || 'Failed to load available agents.'
      );
    } finally {
      setAgentsLoading(false);
    }
  }, [loanId, handleAuthError]);

  useFocusEffect(
    useCallback(() => {
      loadSummary();
    }, [loadSummary])
  );

  const handleRevealAgents = () => {
    setShowAgents(true);
    loadAgents();
  };

  const customer = summary?.customer || {
    _id: loanId,
    name: customerName,
    memberId,
    mobileNo: '',
    location: '',
  };
  const branch = summary?.branch || '';
  const timesAssigned = Number.isFinite(summary?.timesAssigned) ? summary.timesAssigned : 0;
  const customersMet = Number.isFinite(summary?.customersMet) ? summary.customersMet : 0;

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          activeOpacity={0.75}
          accessibilityLabel="Back"
        >
          <Ionicons name="arrow-back" size={22} color="#0F172A" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Assign Task</Text>
        <View style={styles.headerSpacer} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563EB" />
          <Text style={styles.loadingText}>Loading summary...</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={44} color="#DC2626" />
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => {
              setLoading(true);
              loadSummary();
            }}
            activeOpacity={0.8}
          >
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scrollContent}>
          {/* Customer Header Card */}
          <View style={styles.customerCard}>
            <View style={styles.avatarCircle}>
              <Ionicons name="person" size={22} color="#64748B" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.customerName}>{customer.name || '-'}</Text>
              <Text style={styles.loanIdText}>Loan ID: {customer.memberId || '-'}</Text>
            </View>
          </View>

          {/* Summary Metrics */}
          <View style={styles.metricsRow}>
            <View style={styles.metricCard}>
              <Text style={styles.metricValue}>{timesAssigned}</Text>
              <Text style={styles.metricLabel}>Number of Times Assigned</Text>
            </View>
            <View style={styles.metricCard}>
              <Text style={styles.metricValue}>{customersMet}</Text>
              <Text style={styles.metricLabel}>Number of Customers Met</Text>
            </View>
          </View>

          {/* Assign Action Button */}
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={handleRevealAgents}
            activeOpacity={0.85}
          >
            <Ionicons name="person-add-outline" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
            <Text style={styles.primaryBtnText}>Assign</Text>
          </TouchableOpacity>

          {/* Available Agents List */}
          {showAgents ? (
            <View style={styles.agentsSection}>
              <Text style={styles.sectionTitle}>Available Agents</Text>

              {agentsLoading ? (
                <View style={styles.inlineCenter}>
                  <ActivityIndicator size="small" color="#2563EB" />
                  <Text style={styles.loadingText}>Loading available agents...</Text>
                </View>
              ) : agentsError ? (
                <View style={styles.inlineCenter}>
                  <Text style={styles.errorText}>{agentsError}</Text>
                  <TouchableOpacity style={styles.retryBtn} onPress={loadAgents} activeOpacity={0.8}>
                    <Text style={styles.retryText}>Retry</Text>
                  </TouchableOpacity>
                </View>
              ) : agents.length === 0 ? (
                <View style={styles.emptyCard}>
                  <Ionicons name="people-outline" size={32} color="#64748B" />
                  <Text style={styles.emptyText}>
                    {agentsMessage || 'No active field agents available in this branch.'}
                  </Text>
                </View>
              ) : (
                agents.map((agent) => {
                  const isAlreadyAssigned = Boolean(agent.alreadyAssignedToThisLoan);
                  return (
                    <View
                      key={String(agent._id)}
                      style={[styles.agentCard, isAlreadyAssigned && styles.agentCardDisabled]}
                    >
                      <View style={styles.agentInfo}>
                        <Text style={[styles.agentName, isAlreadyAssigned && styles.agentNameDisabled]}>
                          {agent.name || '-'}
                        </Text>
                        <Text style={styles.agentId}>
                          Employee ID: {agent.employeeId || '-'}
                        </Text>
                      </View>
                      {isAlreadyAssigned ? (
                        <View style={styles.alreadyAssignedBadge}>
                          <Text style={styles.alreadyAssignedBadgeText}>Already assigned</Text>
                        </View>
                      ) : (
                        <TouchableOpacity
                          style={styles.agentAssignBtn}
                          onPress={() =>
                            navigation.navigate('AdminAssignConfirm', {
                              customer,
                              branch,
                              agent,
                            })
                          }
                          activeOpacity={0.8}
                        >
                          <Text style={styles.agentAssignBtnText}>Assign</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  );
                })
              )}
            </View>
          ) : null}
        </ScrollView>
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
    paddingBottom: 14,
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
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  inlineCenter: {
    alignItems: 'center',
    paddingVertical: 20,
  },
  loadingText: {
    marginTop: 10,
    fontSize: 14,
    color: '#64748B',
  },
  errorText: {
    marginTop: 10,
    fontSize: 14,
    color: '#DC2626',
    textAlign: 'center',
    lineHeight: 20,
  },
  retryBtn: {
    marginTop: 14,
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
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  customerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  avatarCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#F1F5F9',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 14,
  },
  customerName: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F172A',
  },
  loanIdText: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 4,
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 18,
  },
  metricCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
  },
  metricValue: {
    fontSize: 28,
    fontWeight: '800',
    color: '#2563EB',
    marginBottom: 6,
  },
  metricLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    textAlign: 'center',
    lineHeight: 16,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2563EB',
    borderRadius: 14,
    paddingVertical: 14,
    marginBottom: 20,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  agentsSection: {
    marginTop: 4,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 12,
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyText: {
    marginTop: 10,
    fontSize: 14,
    fontWeight: '600',
    color: '#64748B',
    textAlign: 'center',
  },
  agentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 16,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  agentCardDisabled: {
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
  },
  agentInfo: {
    flex: 1,
    marginRight: 12,
  },
  agentName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  agentNameDisabled: {
    color: '#64748B',
  },
  alreadyAssignedBadge: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  alreadyAssignedBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
  },
  agentId: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 3,
  },
  agentAssignBtn: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  agentAssignBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#2563EB',
  },
});
