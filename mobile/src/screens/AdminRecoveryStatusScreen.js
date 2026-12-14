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
import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { adminApiGet } from '../api';
import {
  buildRecoveryFormDisplayRows,
  formatRs,
  formatShortDate,
  isNewRecoveryForm,
} from '../utils/recoveryForm';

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

function SectionHeader({ icon, title }) {
  return (
    <View style={styles.sectionHeader}>
      <Ionicons name={icon} size={15} color="#16A34A" />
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

export default function AdminRecoveryStatusScreen({ navigation, route }) {
  const insets = useSafeAreaInsets();
  const { taskId, customerName = '', memberId = '' } = route?.params || {};

  const [statusData, setStatusData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [formDownloading, setFormDownloading] = useState(false);
  const [formDownloadStatus, setFormDownloadStatus] = useState(null);
  const [formDownloadError, setFormDownloadError] = useState('');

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
          : e.message || 'Failed to load recovery status.'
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

  const assignmentStatus = statusData?.assignmentStatus || 'Not Assigned';
  const isAssigned = assignmentStatus === 'Assigned';
  const agentName = statusData?.agent?.name || '-';
  const agentEmpId = statusData?.agent?.employeeId || '-';
  const recoveryStatus = statusData?.recoveryStatus || 'Not Started';
  const remarksText =
    typeof statusData?.remarks === 'string' && statusData.remarks.trim()
      ? statusData.remarks.trim()
      : 'No remarks available';
  const outcome = statusData?.outcome || null;
  const recoveryForm = statusData?.recoveryForm || null;
  const formAvailable = Boolean(statusData?.formAvailable && outcome === 'Met' && recoveryForm);
  const nextFollowUpDate = statusData?.nextFollowUpDate || null;

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          activeOpacity={0.75}
          accessibilityLabel="Back to recovery tasks"
        >
          <Ionicons name="arrow-back" size={22} color="#0F172A" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Recovery Status</Text>
        <View style={styles.headerSpacer} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563EB" />
          <Text style={styles.loadingText}>Loading recovery status...</Text>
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
            <SectionHeader icon="person-outline" title="Customer" />
            <View style={styles.cardBody}>
              <DetailRow label="Customer Name" value={customerName || '-'} />
              <DetailRow label="Loan ID" value={memberId || '-'} isLast />
            </View>
          </View>

          <View style={styles.card}>
            <SectionHeader icon="trending-up-outline" title="Status Summary" />
            <View style={styles.cardBody}>
              <DetailRow
                label="Assignment Status"
                value={assignmentStatus}
              />
              {isAssigned ? (
                <DetailRow
                  label="Assigned Agent"
                  value={`Assigned Agent: ${agentName} (${agentEmpId})`}
                />
              ) : null}
              <DetailRow
                label="Recovery Status"
                value={`Recovery Status: ${recoveryStatus}`}
                isLast
              />
            </View>
          </View>

          <View style={styles.card}>
            <SectionHeader icon="chatbox-ellipses-outline" title="Recovery Remarks" />
            <View style={styles.cardBody}>
              <Text style={styles.remarksBody}>{remarksText}</Text>
            </View>
          </View>

          {outcome ? (
            <View style={styles.card}>
              <SectionHeader icon="checkmark-circle-outline" title="Customer Outcome" />
              <View style={styles.cardBody}>
                <DetailRow
                  label="Customer Outcome"
                  value={
                    outcome === 'Met'
                      ? 'Customer Met'
                      : outcome === 'Not Met'
                      ? 'Customer Not Met'
                      : outcome
                  }
                  isLast={outcome !== 'Not Met'}
                />
                {outcome === 'Not Met' ? (
                  <DetailRow
                    label="Follow-up Date"
                    value={formatDateValue(nextFollowUpDate)}
                    isLast
                  />
                ) : null}
              </View>
            </View>
          ) : null}

          {outcome === 'Met' && recoveryForm ? (
            <View style={styles.card}>
              <SectionHeader icon="document-attach-outline" title="Recovery Form" />
              <View style={styles.cardBody}>
                {isNewRecoveryForm(recoveryForm) ? (
                  <>
                    {buildRecoveryFormDisplayRows(
                      { recoveryForm },
                      { includeRemarks: !(typeof statusData?.remarks === 'string' && statusData.remarks.trim()) }
                    ).map((row) => (
                      <DetailRow key={row.key} label={row.label} value={row.value} />
                    ))}
                    <DetailRow
                      label="Submitted on"
                      value={formatDateValue(recoveryForm.submittedAt)}
                      isLast
                    />
                  </>
                ) : (
                  <>
                    {recoveryForm.timesAssigned != null ? (
                      <DetailRow
                        label="Times assigned"
                        value={String(recoveryForm.timesAssigned)}
                      />
                    ) : null}
                    {recoveryForm.timesMet != null ? (
                      <DetailRow
                        label="Times met"
                        value={String(recoveryForm.timesMet)}
                      />
                    ) : null}
                    <DetailRow
                      label="Amount collected"
                      value={formatAmountValue(recoveryForm.amountCollected)}
                    />
                    <DetailRow
                      label="Next date of visit"
                      value={formatDateValue(recoveryForm.nextVisitDate)}
                    />
                    <DetailRow
                      label="Amount promised"
                      value={formatAmountValue(recoveryForm.promisedAmount)}
                    />
                    <DetailRow
                      label="Address not found"
                      value={formatBoolValue(recoveryForm.addressNotFound)}
                    />
                    <DetailRow
                      label="Submitted on"
                      value={formatDateValue(recoveryForm.submittedAt)}
                      isLast
                    />
                  </>
                )}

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
                          <Ionicons name="download-outline" size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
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
              </View>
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
});
