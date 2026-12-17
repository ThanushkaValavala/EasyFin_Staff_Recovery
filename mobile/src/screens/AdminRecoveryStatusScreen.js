import { useCallback, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { adminApiGet } from '../api';
import { API_URL } from '../config';
import { downloadAndShareAdminExport } from '../utils/pdfDownload';
import { formatRs, formatShortDate } from '../utils/recoveryForm';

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

function formatBoolValue(val) {
  if (val === true) return 'Yes';
  if (val === false) return 'No';
  return '-';
}

function formatAgentLabel(agent) {
  const name = typeof agent?.name === 'string' ? agent.name.trim() : '';
  const empId = typeof agent?.employeeId === 'string' ? agent.employeeId.trim() : '';
  if (name && empId) return `${name} - ${empId}`;
  if (name) return name;
  if (empId) return empId;
  return '-';
}

function getRecoveryStatusLabel(week) {
  if (!week || week.assignmentStatus !== 'Assigned') {
    return 'Not yet assigned';
  }
  if (week.recoveryStatus === 'Completed') {
    return 'Completed';
  }
  if (week.recoveryStatus === 'In Progress') {
    return 'Active';
  }
  return 'Not Yet Started';
}

function SectionHeader({ icon, title }) {
  return (
    <View style={styles.sectionHeader}>
      <Ionicons name={icon} size={18} color="#15803D" />
      <Text style={styles.sectionTitle}>{title}</Text>
    </View>
  );
}

function DetailRow({ label, value, isLast = false }) {
  return (
    <View style={[styles.row, !isLast && styles.rowBorder]}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

function WeekRowLine({ iconLib = 'mci', iconName, text }) {
  return (
    <View style={styles.weekDetailLine}>
      <View style={styles.weekDetailIconWrap}>
        {iconLib === 'ion' ? (
          <Ionicons name={iconName} size={16} color="#020617" />
        ) : (
          <MaterialCommunityIcons name={iconName} size={16} color="#020617" />
        )}
      </View>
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
  return { label: null, isCompleted: false };
}

function WeekSection({ week, isLast }) {
  const { label: statusLabel, isCompleted } = getWeekHeaderStatus(week);
  const isAssigned = week && week.assignmentStatus === 'Assigned';
  const agent = week?.agent || {};
  const recoveryStatusLabel = getRecoveryStatusLabel(week);

  return (
    <View style={[styles.weekBlock, !isLast && styles.weekBlockBorder]}>
      <View style={styles.weekHeaderRow}>
        <Text style={styles.weekTitle}>Week {week.weekNumber}</Text>
        {statusLabel ? (
          <Text style={[styles.weekStatusText, isCompleted ? styles.weekStatusCompleted : styles.weekStatusPending]}>
            {statusLabel}
          </Text>
        ) : null}
      </View>

      {!isAssigned ? (
        <Text style={styles.weekPendingLine}>Not yet assigned</Text>
      ) : (
        <View style={styles.weekBody}>
          <WeekRowLine
            iconLib="ion"
            iconName="person"
            text={formatAgentLabel(agent)}
          />
          {!isCompleted ? (
            <View style={styles.weekStatusRowsWrap}>
              <Text style={styles.weekStatusDetailRow}>
                <Text style={styles.weekStatusDetailLabel}>Assignment Status: </Text>
                <Text style={styles.weekStatusDetailValue}>Assigned</Text>
              </Text>
              <Text style={styles.weekStatusDetailRow}>
                <Text style={styles.weekStatusDetailLabel}>Recovery Status: </Text>
                <Text
                  style={[
                    styles.weekStatusDetailValue,
                    recoveryStatusLabel === 'Active'
                      ? styles.weekStatusActive
                      : styles.weekStatusNotStarted,
                  ]}
                >
                  {recoveryStatusLabel}
                </Text>
              </Text>
            </View>
          ) : null}

          {isCompleted && week.outcome === 'Met' ? (
            <>
              <WeekRowLine iconName="handshake" text="Customer was met" />
              {week.paymentStatus === 'FULLY_PAID' ? (
                <>
                  <WeekRowLine iconName="wallet" text="Fully paid" />
                  {week.amountPaid !== null && week.amountPaid !== undefined ? (
                    <WeekRowLine
                      iconName="currency-inr"
                      text={`Amount paid: ${formatAmountValue(week.amountPaid)}`}
                    />
                  ) : null}
                </>
              ) : week.paymentStatus === 'PARTIALLY_PAID' ? (
                <>
                  <WeekRowLine iconName="wallet" text="Partially paid" />
                  {week.amountPaid !== null && week.amountPaid !== undefined ? (
                    <WeekRowLine
                      iconName="currency-inr"
                      text={`Amount paid: ${formatAmountValue(week.amountPaid)}`}
                    />
                  ) : null}
                  {week.customerFollowUpDate ? (
                    <WeekRowLine
                      iconName="calendar"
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
                  <WeekRowLine iconName="wallet" text="Money not paid" />
                  <WeekRowLine
                    iconName="calendar"
                    text={
                      week.followUpGiven !== false &&
                      week.customerFollowUpDate &&
                      formatDateValue(week.customerFollowUpDate) !== '-'
                        ? `Follow-up Date: ${formatDateValue(week.customerFollowUpDate)}`
                        : 'Follow-up Date: Not given by the customer.'
                    }
                  />
                </>
              ) : (
                <>
                  {week.amountPaid !== null && week.amountPaid !== undefined ? (
                    <WeekRowLine
                      iconName="currency-inr"
                      text={`Amount paid: ${formatAmountValue(week.amountPaid)}`}
                    />
                  ) : null}
                  {week.customerFollowUpDate ? (
                    <WeekRowLine
                      iconName="calendar"
                      text={`Follow-up date: ${formatDateValue(week.customerFollowUpDate)}`}
                    />
                  ) : null}
                  {week.promisedAmount !== null && week.promisedAmount !== undefined ? (
                    <WeekRowLine
                      iconName="currency-inr"
                      text={`Promised amount: ${formatAmountValue(week.promisedAmount)}`}
                    />
                  ) : null}
                </>
              )}
            </>
          ) : isCompleted && week.outcome === 'Not Met' ? (
            <>
              <WeekRowLine iconName="handshake" text="Customer was not met" />
              {week.agentFollowUpDate ? (
                <WeekRowLine
                  iconName="calendar"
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

export default function AdminRecoveryStatusScreen({ navigation, route }) {
  const insets = useSafeAreaInsets();
  const { taskId } = route?.params || {};

  const [statusData, setStatusData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [formDownloading, setFormDownloading] = useState(false);
  const [formDownloadStatus, setFormDownloadStatus] = useState(null);
  const [formDownloadError, setFormDownloadError] = useState('');
  const [combinedDownloading, setCombinedDownloading] = useState(false);
  const [combinedDownloadStatus, setCombinedDownloadStatus] = useState(null);
  const [combinedDownloadError, setCombinedDownloadError] = useState('');

  const loadStatus = useCallback(async () => {
    if (!taskId) {
      setError('Missing recovery task ID.');
      setLoading(false);
      return;
    }
    setError('');
    try {
      const res = await adminApiGet(`/admin/recovery-tasks/${taskId}/status`);
      setStatusData(res || null);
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
          : e.message || 'Failed to load recovery report.'
      );
    } finally {
      setLoading(false);
    }
  }, [navigation, taskId]);

  useFocusEffect(
    useCallback(() => {
      loadStatus();
    }, [loadStatus])
  );

  const handleRetry = () => {
    setLoading(true);
    loadStatus();
  };

  const handleDownloadCombinedFeedback = async () => {
    if (combinedDownloading || !taskId) return;
    setCombinedDownloading(true);
    setCombinedDownloadStatus(null);
    setCombinedDownloadError('');
    try {
      const token = await SecureStore.getItemAsync('adminToken');
      const memberIdPart = route?.params?.memberId ? String(route.params.memberId) : String(taskId);
      const safeId = memberIdPart.replace(/[^A-Za-z0-9_-]/g, '') || String(taskId);
      const result = await downloadAndShareAdminExport({
        url: `${API_URL}/admin/recovery-tasks/${encodeURIComponent(taskId)}/combined-feedback.pdf`,
        defaultFilename: `Recovery_Feedback_${safeId}.pdf`,
        magicType: 'pdf',
        mimeType: 'application/pdf',
        dialogTitle: 'Combined Agent Feedback PDF',
        uti: 'com.adobe.pdf',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        onAuthError: async () => {
          await SecureStore.deleteItemAsync('adminToken');
          await SecureStore.deleteItemAsync('adminData');
          navigation.reset({ index: 0, routes: [{ name: 'Entry' }] });
        },
      });
      if (!result?.authHandled) {
        setCombinedDownloadStatus('success');
      }
    } catch (e) {
      console.warn('[AdminRecoveryStatus] Combined feedback PDF download failed:', e);
      setCombinedDownloadStatus('error');
      const msg = e?.message || 'Could not download combined agent feedback PDF.';
      setCombinedDownloadError(
        msg === 'Network request failed'
          ? 'Unable to reach the server. Please check your connection and try again.'
          : msg
      );
    } finally {
      setCombinedDownloading(false);
    }
  };

  const handleDownloadForm = async () => {
    if (formDownloading || !taskId) return;
    setFormDownloading(true);
    setFormDownloadStatus(null);
    setFormDownloadError('');
    try {
      const res = await adminApiGet(`/admin/recovery-tasks/${encodeURIComponent(taskId)}/form-link`);
      const url = res?.url;
      if (!url || typeof url !== 'string') {
        throw new Error('Missing download link');
      }
      await Linking.openURL(url);
      setFormDownloadStatus('success');
    } catch (e) {
      if (e && (e.status === 401 || e.status === 403)) {
        await SecureStore.deleteItemAsync('adminToken');
        await SecureStore.deleteItemAsync('adminData');
        navigation.reset({ index: 0, routes: [{ name: 'Entry' }] });
        return;
      }
      console.warn('[AdminRecoveryStatus] PDF download failed:', e);
      setFormDownloadStatus('error');
      const reason = e?.message ? `: ${e.message}` : '. Please try again.';
      setFormDownloadError(`Could not download the recovery form${reason}`);
    } finally {
      setFormDownloading(false);
    }
  };

  const outcome = statusData?.outcome || null;
  const recoveryForm = statusData?.recoveryForm || null;
  const formAvailable = Boolean(statusData?.formAvailable && outcome === 'Met' && recoveryForm);
  const report = statusData?.report || {};
  const counts = statusData?.counts || {};
  const weeks = Array.isArray(statusData?.weeks) && statusData.weeks.length === 4
    ? statusData.weeks
    : [1, 2, 3, 4].map((w) => ({
        weekNumber: w,
        assignmentStatus: 'Not Assigned',
        recoveryStatus: 'Not yet assigned',
      }));
  const assignedWeeks = weeks.filter((w) => w && w.assignmentStatus === 'Assigned');

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          activeOpacity={0.75}
          accessibilityLabel="Back to recovery tasks"
        >
          <Ionicons name="arrow-back" size={22} color="#020617" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Recovery Report</Text>
        <View style={styles.headerSpacer} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563EB" />
          <Text style={styles.loadingText}>Loading recovery report...</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={44} color="#DC2626" />
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={handleRetry} activeOpacity={0.8}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={styles.card}>
            <SectionHeader icon="wallet" title="Amount Summary" />
            <View style={styles.cardBody}>
              <DetailRow label="Total EMI Amount" value={formatINR(report.totalEmiAmount)} />
              <DetailRow label="Amount Paid" value={formatINR(report.amountPaid ?? 0)} />
              <DetailRow
                label="Pending EMI Amount to be Paid"
                value={formatINR(report.pendingAmount)}
                isLast
              />
            </View>
          </View>

          <View style={styles.countsRow}>
            <View style={styles.countCard}>
              <Text style={styles.countValue}>{counts.timesAssigned ?? 0}</Text>
              <Text style={styles.countLabel}>Times Assigned</Text>
            </View>
            <View style={styles.countCard}>
              <Text style={[styles.countValue, styles.countVisitedValue]}>
                {counts.timesVisited ?? 0}
              </Text>
              <Text style={styles.countLabel}>Times Visited</Text>
            </View>
            <View style={styles.countCard}>
              <Text style={[styles.countValue, styles.countNotVisitedValue]}>
                {counts.timesNotVisited ?? 0}
              </Text>
              <Text style={styles.countLabel}>Times Not Visited</Text>
            </View>
          </View>

          {assignedWeeks.length > 0 ? (
            <View style={styles.card}>
              <SectionHeader icon="trending-up" title="Status Summary" />
              <View style={styles.cardBody}>
                {assignedWeeks.map((week, idx) => (
                  <WeekSection
                    key={String(week.weekNumber || idx + 1)}
                    week={week}
                    isLast={idx === assignedWeeks.length - 1}
                  />
                ))}
              </View>
            </View>
          ) : null}

          <View style={styles.downloadWrap}>
            <TouchableOpacity
              style={[styles.combinedBtn, combinedDownloading && styles.downloadBtnDisabled]}
              onPress={handleDownloadCombinedFeedback}
              disabled={combinedDownloading}
              activeOpacity={0.8}
            >
              {combinedDownloading ? (
                <>
                  <ActivityIndicator size="small" color="#FFFFFF" style={{ marginRight: 8 }} />
                  <Text style={styles.downloadBtnText}>Generating PDF...</Text>
                </>
              ) : (
                <>
                  <Ionicons name="document-text-outline" size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
                  <Text style={styles.downloadBtnText}>Combined Agent Feedback – Download PDF</Text>
                </>
              )}
            </TouchableOpacity>
            {combinedDownloadStatus === 'success' ? (
              <Text style={styles.downloadSuccessText}>
                Combined Agent Feedback PDF ready.
              </Text>
            ) : combinedDownloadStatus === 'error' || combinedDownloadError ? (
              <Text style={styles.downloadErrorText}>{combinedDownloadError}</Text>
            ) : null}
          </View>

          {formAvailable ? (
            <View style={styles.downloadWrap}>
              <TouchableOpacity
                style={[styles.downloadBtn, formDownloading && styles.downloadBtnDisabled]}
                onPress={handleDownloadForm}
                disabled={formDownloading}
                activeOpacity={0.8}
              >
                {formDownloading ? (
                  <>
                    <ActivityIndicator size="small" color="#FFFFFF" style={{ marginRight: 8 }} />
                    <Text style={styles.downloadBtnText}>Downloading...</Text>
                  </>
                ) : (
                  <>
                    <Ionicons name="download" size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
                    <Text style={styles.downloadBtnText}>Download Form</Text>
                  </>
                )}
              </TouchableOpacity>
              {formDownloadStatus === 'success' ? (
                <Text style={styles.downloadSuccessText}>
                  Download started. Check your notifications or Downloads.
                </Text>
              ) : formDownloadStatus === 'error' || formDownloadError ? (
                <Text style={styles.downloadErrorText}>{formDownloadError}</Text>
              ) : null}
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
  scrollContent: {
    padding: 12,
    paddingBottom: 24,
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
    paddingVertical: 7,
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
  cardBody: {
    paddingHorizontal: 12,
    paddingVertical: 2,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingVertical: 7,
  },
  rowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  rowLabel: {
    flex: 1,
    fontSize: 13,
    color: '#64748B',
    fontWeight: '400',
    marginRight: 10,
  },
  rowValue: {
    flex: 1,
    fontSize: 13,
    color: '#0F172A',
    fontWeight: '600',
    textAlign: 'right',
  },
  countsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  countCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 4,
    elevation: 1,
  },
  countValue: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 3,
  },
  countVisitedValue: {
    color: '#16A34A',
  },
  countNotVisitedValue: {
    color: '#DC2626',
  },
  countLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 14,
  },
  remarksBody: {
    fontSize: 13,
    color: '#0F172A',
    lineHeight: 19,
    paddingVertical: 8,
  },
  downloadWrap: {
    marginTop: 8,
    marginBottom: 8,
  },
  downloadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2563EB',
    borderRadius: 10,
    minHeight: 42,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  combinedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#15803D',
    borderRadius: 10,
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  downloadBtnDisabled: {
    opacity: 0.65,
  },
  downloadBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  downloadSuccessText: {
    marginTop: 8,
    fontSize: 12,
    color: '#15803D',
    textAlign: 'center',
    fontWeight: '600',
  },
  downloadErrorText: {
    marginTop: 8,
    fontSize: 12,
    color: '#DC2626',
    textAlign: 'center',
    fontWeight: '500',
  },
  weekBlock: {
    paddingVertical: 10,
  },
  weekBlockBorder: {
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  weekHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  weekTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  weekStatusText: {
    fontSize: 13,
    fontWeight: '600',
  },
  weekStatusCompleted: {
    color: '#16A34A',
  },
  weekStatusPending: {
    color: '#64748B',
  },
  weekBody: {
    gap: 3,
  },
  weekPendingLine: {
    fontSize: 13,
    color: '#64748B',
    lineHeight: 18,
  },
  weekDetailLine: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  weekDetailIconWrap: {
    width: 18,
    marginRight: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekDetailText: {
    flex: 1,
    fontSize: 13,
    color: '#0F172A',
    lineHeight: 18,
  },
  weekStatusRowsWrap: {
    marginLeft: 26,
    marginTop: 2,
    gap: 2,
  },
  weekStatusDetailRow: {
    fontSize: 13,
    lineHeight: 18,
  },
  weekStatusDetailLabel: {
    fontWeight: '600',
    color: '#334155',
  },
  weekStatusDetailValue: {
    fontWeight: '700',
    color: '#0F172A',
  },
  weekStatusActive: {
    color: '#2563EB',
  },
  weekStatusNotStarted: {
    color: '#64748B',
  },
});
