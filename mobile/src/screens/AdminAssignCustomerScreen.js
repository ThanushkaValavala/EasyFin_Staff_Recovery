import { useCallback, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Modal,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { adminApiGet, adminApiPost } from '../api';
import { formatRs, formatShortDate } from '../utils/recoveryForm';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatText(value) {
  if (value === null || value === undefined) return '-';
  const str = String(value).trim();
  if (!str || str === 'NaN' || str === 'undefined' || str === 'null') return '-';
  return str;
}

function formatNumber(value) {
  if (value === null || value === undefined || value === '') return '-';
  const num = Number(value);
  if (!Number.isFinite(num)) return '-';
  return String(num);
}

function formatINR(value) {
  if (value === null || value === undefined || value === '') return '-';
  const num = Number(value);
  if (!Number.isFinite(num)) return '-';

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

function isMissingValue(value) {
  return value === null || value === undefined || String(value).trim() === '';
}

function resolveTotalPending(loan) {
  if (!loan) return null;
  if (!isMissingValue(loan.totalPending) && Number.isFinite(Number(loan.totalPending))) {
    return Number(loan.totalPending);
  }
  if (isMissingValue(loan.pendingEMI) && isMissingValue(loan.approxPendingFine)) {
    return null;
  }
  const emiNum = Number(loan.pendingEMI);
  const fineNum = Number(loan.approxPendingFine);
  const safeEmi = !isMissingValue(loan.pendingEMI) && Number.isFinite(emiNum) ? emiNum : 0;
  const safeFine = !isMissingValue(loan.approxPendingFine) && Number.isFinite(fineNum) ? fineNum : 0;
  return safeEmi + safeFine;
}

function formatDate(value) {
  if (value === null || value === undefined || value === '') return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  const day = String(d.getDate()).padStart(2, '0');
  const month = MONTHS[d.getMonth()];
  const year = d.getFullYear();
  return `${day} ${month} ${year}`;
}

function formatDateValue(val) {
  if (!val) return '-';
  const str = String(val).trim();
  if (!str) return '-';
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return formatShortDate(str) || '-';
  }
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return '-';
  const ist = new Date(d.getTime() + 330 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  return formatShortDate(`${y}-${m}-${day}`) || '-';
}

function formatAmountValue(val) {
  if (val === undefined || val === null || val === '') return '-';
  const num = Number(val);
  if (!Number.isFinite(num)) return '-';
  return formatRs(num);
}

function DetailRow({ label, value, isLast = false, emphasize = false }) {
  return (
    <View style={[styles.row, !isLast && styles.rowBorder, emphasize && styles.rowEmphasize]}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, emphasize && styles.rowValueEmphasize]}>{value}</Text>
    </View>
  );
}

function WeekRowLine({ iconLib = 'mci', iconName, text }) {
  return (
    <View style={styles.weekDetailLine}>
      {iconLib === 'ion' ? (
        <Ionicons name={iconName} size={14} color="#0F172A" style={styles.weekDetailIcon} />
      ) : (
        <MaterialCommunityIcons name={iconName} size={14} color="#0F172A" style={styles.weekDetailIcon} />
      )}
      <Text style={styles.weekDetailText}>{text}</Text>
    </View>
  );
}

function getWeekHeaderStatus(week) {
  if (!week || week.assignmentStatus !== 'Assigned') {
    return { label: 'Not assigned', isCompleted: false };
  }
  if (week.recoveryStatus === 'Completed') {
    return { label: 'Completed', isCompleted: true };
  }
  if (week.recoveryStatus === 'In Progress') {
    return { label: 'In Progress', isCompleted: false };
  }
  return { label: 'Not yet started', isCompleted: false };
}

function WeekSection({ week, isLast }) {
  const { label: statusLabel, isCompleted } = getWeekHeaderStatus(week);
  const isAssigned = week && week.assignmentStatus === 'Assigned';
  const agent = week?.agent || {};

  return (
    <View style={[styles.weekBlock, !isLast && styles.weekBlockBorder]}>
      <View style={styles.weekHeaderRow}>
        <Text style={styles.weekTitle}>Week {week.weekNumber}</Text>
        <Text style={[styles.weekStatusText, isCompleted ? styles.weekStatusCompleted : styles.weekStatusPending]}>
          {statusLabel}
        </Text>
      </View>

      {!isAssigned ? (
        <Text style={styles.weekPendingLine}>Not yet assigned</Text>
      ) : !isCompleted ? (
        <View style={styles.weekBody}>
          <WeekRowLine
            iconLib="ion"
            iconName="person-outline"
            text={`${agent.name || '-'} / ${agent.employeeId || '-'} / ${agent.phone || '-'}`}
          />
          <Text style={styles.weekPendingLine}>Assignment Status: Assigned</Text>
          <Text style={styles.weekPendingLine}>
            Recovery Status: {week.recoveryStatus === 'In Progress' ? 'In Progress' : 'Not yet started'}
          </Text>
        </View>
      ) : (
        <View style={styles.weekBody}>
          <WeekRowLine
            iconLib="ion"
            iconName="person-outline"
            text={`${agent.name || '-'} / ${agent.employeeId || '-'} / ${agent.phone || '-'}`}
          />

          {week.outcome === 'Met' ? (
            <>
              <WeekRowLine iconName="handshake-outline" text="Customer was met" />
              {week.paymentStatus === 'FULLY_PAID' ? (
                <WeekRowLine iconName="wallet-outline" text="Fully paid" />
              ) : week.paymentStatus === 'PARTIALLY_PAID' ? (
                <>
                  <WeekRowLine iconName="wallet-outline" text="Partially paid" />
                  {week.amountPaid !== null && week.amountPaid !== undefined ? (
                    <WeekRowLine
                      iconName="currency-inr"
                      text={`Amount paid: ${formatAmountValue(week.amountPaid)}`}
                    />
                  ) : null}
                  {week.customerFollowUpDate ? (
                    <WeekRowLine
                      iconName="calendar-outline"
                      text={`Follow-up date given by customer: ${formatDateValue(week.customerFollowUpDate)}`}
                    />
                  ) : null}
                  {week.promisedAmount !== null && week.promisedAmount !== undefined ? (
                    <WeekRowLine
                      iconName="currency-inr"
                      text={`Promised amount: ${formatAmountValue(week.promisedAmount)}`}
                    />
                  ) : null}
                </>
              ) : week.paymentStatus === 'NOT_PAID' ? (
                <>
                  <WeekRowLine iconName="wallet-outline" text="Money not paid" />
                  {week.customerFollowUpDate ? (
                    <WeekRowLine
                      iconName="calendar-outline"
                      text={`Follow-up date given by customer: ${formatDateValue(week.customerFollowUpDate)}`}
                    />
                  ) : null}
                </>
              ) : null}
            </>
          ) : week.outcome === 'Not Met' ? (
            <>
              <WeekRowLine iconName="handshake-outline" text="Customer was not met" />
              {week.agentFollowUpDate ? (
                <WeekRowLine
                  iconName="calendar-outline"
                  text={`Follow-up date given by agent: ${formatDateValue(week.agentFollowUpDate)}`}
                />
              ) : null}
            </>
          ) : null}
        </View>
      )}
    </View>
  );
}

export default function AdminAssignCustomerScreen({ navigation, route }) {
  const insets = useSafeAreaInsets();
  const { loanId, customerName = '', memberId = '' } = route.params || {};

  const [loan, setLoan] = useState(null);
  const [summary, setSummary] = useState(null);
  const [statusData, setStatusData] = useState(null);
  const [agents, setAgents] = useState([]);
  const [agentsMessage, setAgentsMessage] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [selectedAgent, setSelectedAgent] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [assignError, setAssignError] = useState('');
  const [showSuccessModal, setShowSuccessModal] = useState(false);

  const handleAuthError = useCallback(async () => {
    await SecureStore.deleteItemAsync('adminToken');
    await SecureStore.deleteItemAsync('adminData');
    navigation.reset({ index: 0, routes: [{ name: 'Entry' }] });
  }, [navigation]);

  const loadAll = useCallback(async () => {
    if (!loanId) {
      setError('Missing customer loan ID.');
      setLoading(false);
      return;
    }
    setError('');
    try {
      const [loanRes, summaryRes, statusRes, agentsRes] = await Promise.all([
        adminApiGet(`/admin/recovery-tasks/${loanId}`),
        adminApiGet(`/admin/assign-tasks/${loanId}/summary`),
        adminApiGet(`/admin/recovery-tasks/${loanId}/status`),
        adminApiGet(`/admin/assign-tasks/${loanId}/available-agents`),
      ]);
      setLoan(loanRes?.task || null);
      setSummary(summaryRes || null);
      setStatusData(statusRes || null);
      setAgents(Array.isArray(agentsRes?.agents) ? agentsRes.agents : []);
      setAgentsMessage(typeof agentsRes?.message === 'string' ? agentsRes.message : '');
    } catch (e) {
      if (e.status === 401 || e.status === 403) {
        await handleAuthError();
        return;
      }
      setError(
        e.isNetworkError || e.message === 'Network request failed'
          ? 'Unable to reach the server. Please check your connection and try again.'
          : e.message || 'Failed to load customer assignment details.'
      );
    } finally {
      setLoading(false);
    }
  }, [loanId, handleAuthError]);

  useFocusEffect(
    useCallback(() => {
      loadAll();
    }, [loadAll])
  );

  const handleAssignCustomer = async () => {
    if (submitting) return;
    if (!selectedAgent || !selectedAgent._id) {
      setAssignError('Please select an agent before assigning.');
      return;
    }

    setAssignError('');
    setSubmitting(true);
    try {
      const res = await adminApiPost(`/admin/assign-tasks/${loanId}/assign`, {
        staffId: selectedAgent._id,
      });
      if (!res || res.success !== true) {
        throw new Error(res?.message || 'Failed to save assignment.');
      }
      setSelectedAgent(null);
      setDropdownOpen(false);
      setShowSuccessModal(true);
      await loadAll();
    } catch (e) {
      if (e.status === 401 || e.status === 403) {
        await handleAuthError();
        return;
      }
      setAssignError(
        e.isNetworkError || e.message === 'Network request failed'
          ? 'Unable to reach the server. Please check your connection and try again.'
          : e.message || 'Failed to assign customer.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const customer = summary?.customer || {
    _id: loanId,
    name: loan?.name || customerName,
    memberId: loan?.memberId || memberId,
    mobileNo: loan?.mobileNo || '',
    location: loan?.location || '',
  };
  const branch = summary?.branch || loan?.branch || '';
  const timesAssigned = Number.isFinite(summary?.timesAssigned) ? summary.timesAssigned : 0;
  const customersMet = Number.isFinite(summary?.customersMet) ? summary.customersMet : 0;

  const weeks =
    Array.isArray(statusData?.weeks) && statusData.weeks.length === 4
      ? statusData.weeks
      : [1, 2, 3, 4].map((w) => ({
          weekNumber: w,
          assignmentStatus: 'Not Assigned',
          recoveryStatus: 'Not yet assigned',
        }));

  const pendingRows = [
    { label: 'Pending EMI Count', value: formatNumber(loan?.pendingEMICount) },
    { label: 'Pending EMI Amount', value: formatINR(loan?.pendingEMI) },
    { label: 'Pending Fine', value: formatINR(loan?.approxPendingFine) },
    {
      label: 'Total Pending Amount',
      value: formatINR(resolveTotalPending(loan)),
      emphasize: true,
    },
  ];

  if (loan && !isMissingValue(loan.approxPendingRisk)) {
    pendingRows.push({
      label: 'Approx. Pending Risk',
      value: formatINR(loan.approxPendingRisk),
    });
  }
  if (loan && !isMissingValue(loan.latestCollectionDate)) {
    pendingRows.push({
      label: 'Latest Collection Date',
      value: formatDate(loan.latestCollectionDate),
    });
  }
  if (loan && !isMissingValue(loan.lastPaymentAmount)) {
    pendingRows.push({
      label: 'Last Payment Amount',
      value: formatINR(loan.lastPaymentAmount),
    });
  }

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
        <Text style={styles.headerTitle}>Assignment Details</Text>
        <View style={styles.headerSpacer} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563EB" />
          <Text style={styles.loadingText}>Loading customer details...</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={44} color="#DC2626" />
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => {
              setLoading(true);
              loadAll();
            }}
            activeOpacity={0.8}
          >
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          {/* A. Customer Details (Purple heading & purple customer icon) */}
          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <View style={styles.purpleIconCircle}>
                <Ionicons name="person" size={18} color="#7C3AED" />
              </View>
              <Text style={styles.purpleHeading}>Customer Details</Text>
            </View>
            <View style={styles.cardBody}>
              <DetailRow label="Customer Name" value={formatText(loan?.name || customer.name)} />
              <DetailRow label="Phone Number" value={formatText(loan?.mobileNo || customer.mobileNo)} />
              <DetailRow label="Address / Location" value={formatText(loan?.location || customer.location)} />
              <DetailRow label="Branch" value={formatText(branch)} isLast />
            </View>
          </View>

          {/* B. Loan Summary (Bold Blue heading) */}
          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <Ionicons name="document-text-outline" size={17} color="#2563EB" />
              <Text style={styles.blueHeading}>Loan Summary</Text>
            </View>
            <View style={styles.cardBody}>
              <DetailRow label="Loan ID" value={formatText(loan?.memberId || customer.memberId)} />
              <DetailRow label="Loan Date" value={formatDate(loan?.loanDate)} />
              <DetailRow label="Loan Amount" value={formatINR(loan?.loanAmount)} />
              <DetailRow label="Monthly EMI" value={formatINR(loan?.monthlyEMI)} />
              <DetailRow label="Loan Status" value={formatText(loan?.loanStatus)} isLast />
            </View>
          </View>

          {/* C. Loan Pending Details */}
          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <Ionicons name="wallet-outline" size={17} color="#2563EB" />
              <Text style={styles.blueHeading}>Loan Pending Details</Text>
            </View>
            <View style={styles.cardBody}>
              {pendingRows.map((row, idx) => (
                <DetailRow
                  key={row.label}
                  label={row.label}
                  value={row.value}
                  emphasize={row.emphasize}
                  isLast={idx === pendingRows.length - 1}
                />
              ))}
            </View>
          </View>

          {/* D. Assignment Count and Customer Met Count */}
          <View style={styles.metricsRow}>
            <View style={styles.metricCard}>
              <Text style={styles.metricValue}>{timesAssigned}</Text>
              <Text style={styles.metricLabel}>Assignment Count</Text>
            </View>
            <View style={styles.metricCard}>
              <Text style={styles.metricValue}>{customersMet}</Text>
              <Text style={styles.metricLabel}>Customer Met Count</Text>
            </View>
          </View>

          {/* E. Summary – Weekly-wise Recovery Summary (Bold Green heading) */}
          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <Ionicons name="trending-up-outline" size={17} color="#16A34A" />
              <Text style={styles.greenHeading}>Summary</Text>
            </View>
            <View style={styles.cardBody}>
              {weeks.map((week, idx) => (
                <WeekSection
                  key={String(week.weekNumber || idx + 1)}
                  week={week}
                  isLast={idx === weeks.length - 1}
                />
              ))}
            </View>
          </View>

          {/* F. Select Agent – Same Screen (Blue accent) */}
          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <Ionicons name="people-outline" size={17} color="#2563EB" />
              <Text style={styles.blueHeading}>Select Agent</Text>
            </View>

            {timesAssigned >= 4 ? (
              <View style={styles.limitBox}>
                <Ionicons name="checkmark-done-circle-outline" size={24} color="#16A34A" style={{ marginRight: 8 }} />
                <Text style={styles.limitText}>
                  Maximum of 4 weekly assignments reached for this customer.
                </Text>
              </View>
            ) : agents.length === 0 ? (
              <View style={styles.emptyAgentsBox}>
                <Ionicons name="people-outline" size={24} color="#64748B" />
                <Text style={styles.emptyAgentsText}>
                  {agentsMessage || 'No active field agents available in this branch.'}
                </Text>
              </View>
            ) : (
              <>
                <TouchableOpacity
                  style={[styles.dropdownTrigger, dropdownOpen && styles.dropdownTriggerOpen]}
                  onPress={() => setDropdownOpen((prev) => !prev)}
                  activeOpacity={0.8}
                  accessibilityLabel="Select Agent Dropdown"
                >
                  <View style={{ flex: 1 }}>
                    {selectedAgent ? (
                      <>
                        <Text style={styles.dropdownSelectedName}>{selectedAgent.name || '-'}</Text>
                        <Text style={styles.dropdownSelectedId}>
                          Employee ID: {selectedAgent.employeeId || '-'}
                        </Text>
                      </>
                    ) : (
                      <Text style={styles.dropdownPlaceholder}>Select an agent...</Text>
                    )}
                  </View>
                  <Ionicons
                    name={dropdownOpen ? 'chevron-up' : 'chevron-down'}
                    size={20}
                    color="#2563EB"
                  />
                </TouchableOpacity>

                {dropdownOpen ? (
                  <View style={styles.dropdownList}>
                    {agents.map((agent, idx) => {
                      const isSelected = selectedAgent && String(selectedAgent._id) === String(agent._id);
                      return (
                        <TouchableOpacity
                          key={String(agent._id)}
                          style={[
                            styles.dropdownItem,
                            idx < agents.length - 1 && styles.dropdownItemBorder,
                            isSelected && styles.dropdownItemSelected,
                          ]}
                          onPress={() => {
                            setSelectedAgent(agent);
                            setDropdownOpen(false);
                            setAssignError('');
                          }}
                          activeOpacity={0.75}
                        >
                          <View style={{ flex: 1 }}>
                            <Text
                              style={[
                                styles.dropdownItemName,
                                isSelected && styles.dropdownItemNameSelected,
                              ]}
                            >
                              {agent.name || '-'}
                            </Text>
                            <Text style={styles.dropdownItemId}>
                              Employee ID: {agent.employeeId || '-'}
                            </Text>
                          </View>
                          {isSelected ? (
                            <Ionicons name="checkmark-circle" size={20} color="#2563EB" />
                          ) : null}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                ) : null}

                {assignError ? (
                  <View style={styles.errorBanner}>
                    <Ionicons name="alert-circle-outline" size={18} color="#DC2626" style={{ marginRight: 8 }} />
                    <Text style={styles.errorBannerText}>{assignError}</Text>
                  </View>
                ) : null}

                {/* G. Assign Customer Button (Blue) */}
                <TouchableOpacity
                  style={[styles.assignCustomerBtn, submitting && styles.assignCustomerBtnDisabled]}
                  onPress={handleAssignCustomer}
                  disabled={submitting}
                  activeOpacity={0.85}
                  accessibilityLabel="Assign Customer"
                >
                  {submitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Ionicons name="person-add-outline" size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
                      <Text style={styles.assignCustomerBtnText}>Assign Customer</Text>
                    </>
                  )}
                </TouchableOpacity>
              </>
            )}
          </View>
        </ScrollView>
      )}

      {/* Success Modal shown ONLY after backend confirms assignment saved */}
      <Modal visible={showSuccessModal} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Ionicons name="checkmark-circle" size={60} color="#16A34A" style={{ marginBottom: 12 }} />
            <Text style={styles.modalTitle}>Assignment Successful</Text>
            <TouchableOpacity
              style={styles.modalBtn}
              onPress={() => setShowSuccessModal(false)}
              activeOpacity={0.85}
            >
              <Text style={styles.modalBtnText}>OK</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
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
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28,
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
    padding: 14,
    paddingBottom: 36,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 10,
    marginBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  purpleIconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#F5F3FF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  purpleHeading: {
    fontSize: 15,
    fontWeight: '700',
    color: '#7C3AED',
    marginLeft: 8,
  },
  blueHeading: {
    fontSize: 15,
    fontWeight: '700',
    color: '#2563EB',
    marginLeft: 8,
  },
  greenHeading: {
    fontSize: 15,
    fontWeight: '700',
    color: '#16A34A',
    marginLeft: 8,
  },
  cardBody: {
    paddingTop: 2,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingVertical: 8,
  },
  rowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  rowEmphasize: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 8,
    borderRadius: 8,
    marginTop: 2,
  },
  rowLabel: {
    flex: 1,
    fontSize: 13,
    color: '#64748B',
    marginRight: 10,
  },
  rowValue: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0F172A',
    textAlign: 'right',
    flexShrink: 1,
  },
  rowValueEmphasize: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  metricCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
  },
  metricValue: {
    fontSize: 24,
    fontWeight: '800',
    color: '#2563EB',
  },
  metricLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    textAlign: 'center',
    marginTop: 4,
  },
  weekBlock: {
    paddingVertical: 10,
  },
  weekBlockBorder: {
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  weekHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  weekTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  weekStatusText: {
    fontSize: 12,
    fontWeight: '700',
  },
  weekStatusCompleted: {
    color: '#16A34A',
  },
  weekStatusPending: {
    color: '#64748B',
  },
  weekBody: {
    gap: 4,
  },
  weekDetailLine: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  weekDetailIcon: {
    marginTop: 2,
    marginRight: 6,
  },
  weekDetailText: {
    flex: 1,
    fontSize: 13,
    color: '#334155',
    lineHeight: 18,
  },
  weekPendingLine: {
    fontSize: 13,
    color: '#64748B',
  },
  limitBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 10,
    padding: 12,
    marginTop: 4,
  },
  limitText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: '#15803D',
  },
  emptyAgentsBox: {
    alignItems: 'center',
    paddingVertical: 16,
    gap: 6,
  },
  emptyAgentsText: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
  },
  dropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    marginTop: 4,
  },
  dropdownTriggerOpen: {
    borderColor: '#2563EB',
    backgroundColor: '#EFF6FF',
  },
  dropdownPlaceholder: {
    fontSize: 14,
    color: '#94A3B8',
  },
  dropdownSelectedName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  dropdownSelectedId: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  dropdownList: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
  },
  dropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  dropdownItemBorder: {
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  dropdownItemSelected: {
    backgroundColor: '#EFF6FF',
  },
  dropdownItemName: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
  },
  dropdownItemNameSelected: {
    color: '#2563EB',
    fontWeight: '700',
  },
  dropdownItemId: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 10,
    marginTop: 12,
  },
  errorBannerText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: '#DC2626',
  },
  assignCustomerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2563EB',
    borderRadius: 12,
    paddingVertical: 14,
    marginTop: 14,
  },
  assignCustomerBtnDisabled: {
    opacity: 0.65,
  },
  assignCustomerBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 300,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 24,
    alignItems: 'center',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 18,
    textAlign: 'center',
  },
  modalBtn: {
    backgroundColor: '#2563EB',
    borderRadius: 10,
    paddingHorizontal: 32,
    paddingVertical: 10,
  },
  modalBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
