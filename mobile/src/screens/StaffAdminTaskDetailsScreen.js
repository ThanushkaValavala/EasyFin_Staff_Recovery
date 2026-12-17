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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { apiGet, apiPost } from '../api';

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

function formatDate(value) {
  if (value === null || value === undefined || value === '') return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  const day = String(d.getDate()).padStart(2, '0');
  const month = MONTHS[d.getMonth()];
  const year = d.getFullYear();
  return `${day} ${month} ${year}`;
}

function DetailRow({ label, value, icon = null, isLast = false, emphasize = false }) {
  return (
    <View style={[styles.row, !isLast && styles.rowBorder]}>
      <View style={styles.rowLabelWrap}>
        {icon ? (
          <Ionicons
            name={icon}
            size={16}
            color={emphasize ? '#DC2626' : '#64748B'}
            style={styles.rowIcon}
          />
        ) : null}
        <Text style={[styles.rowLabel, emphasize && styles.rowLabelEmphasize]}>{label}</Text>
      </View>
      <Text style={[styles.rowValue, emphasize && styles.rowValueEmphasize]}>{value}</Text>
    </View>
  );
}

export default function StaffAdminTaskDetailsScreen({ navigation, route }) {
  const insets = useSafeAreaInsets();
  const assignmentId = route?.params?.assignmentId;
  const fallbackCustomer = route?.params?.customer || {};

  const [assignment, setAssignment] = useState(null);
  const [loan, setLoan] = useState(null);
  const [amountPaid, setAmountPaid] = useState(null);
  const [totalPending, setTotalPending] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState('');

  const loadDetails = useCallback(async () => {
    if (!assignmentId) {
      setError('Missing task assignment ID.');
      setLoading(false);
      return;
    }
    setError('');
    try {
      const res = await apiGet(`/tasks/admin/${assignmentId}`);
      setAssignment(res?.assignment || null);
      setLoan(res?.loan || null);
      setAmountPaid(res?.amountPaid ?? 0);
      setTotalPending(res?.totalPending ?? null);
    } catch (e) {
      setError(
        e.isNetworkError || e.message === 'Network request failed'
          ? 'Unable to reach the server. Please check your connection and try again.'
          : e?.data?.message || e.message || 'Failed to load task details.'
      );
    } finally {
      setLoading(false);
    }
  }, [assignmentId]);

  useFocusEffect(
    useCallback(() => {
      loadDetails();
    }, [loadDetails])
  );

  const handleRetry = () => {
    setLoading(true);
    loadDetails();
  };

  const handleStartRecovery = async () => {
    if (starting || !assignmentId) return;
    setStartError('');
    setStarting(true);

    try {
      const res = await apiPost(`/tasks/admin/${assignmentId}/start`, {});
      if (res && res.success) {
        const customerName = loan?.name || fallbackCustomer.customerName || '';
        const memberId = loan?.memberId || fallbackCustomer.customerId || '';
        const loc = loan?.location || fallbackCustomer.location || '';
        const customerObj = res.customer || {
          ...fallbackCustomer,
          _id: assignmentId,
          customerId: memberId,
          customerName,
          name: customerName,
          phoneNumber: loan?.mobileNo || fallbackCustomer.phoneNumber || '',
          fullAddress: loc,
          location: loc,
          area: loc,
          isAdminTask: true,
          adminAssignmentId: assignmentId,
          adminLoanRef: loan?._id || fallbackCustomer.adminLoanRef,
        };

        navigation.navigate('StartRecovery', {
          customer: customerObj,
          customerId: memberId,
          sessionId: res.session?.sessionId,
          area: loc,
          adminAssignmentId: assignmentId,
          adminLoanRef: loan?._id || customerObj.adminLoanRef,
          plannedLocation: {
            name: loc || 'Customer Location',
            latitude: fallbackCustomer.latitude || 0,
            longitude: fallbackCustomer.longitude || 0,
          },
          plannedPersonCount: 1,
          plannedNames: [customerName],
        });
      } else {
        setStartError(res?.message || 'Failed to start recovery.');
      }
    } catch (err) {
      const errMsg = err?.data?.message || err.message || 'Could not start recovery.';
      setStartError(errMsg);
    } finally {
      setStarting(false);
    }
  };

  const sections = loan
    ? [
        {
          title: 'Customer Details',
          rows: [
            { label: 'Customer Name', value: formatText(loan.name) },
            { label: 'Loan ID', value: formatText(loan.memberId) },
            { label: 'Mobile Number', value: formatText(loan.mobileNo) },
            { label: 'Location', value: formatText(loan.location) },
            { label: 'Group', value: formatText(loan.group) },
          ],
        },
        {
          title: 'Loan Summary',
          rows: [
            { label: 'Loan Date', value: formatDate(loan.loanDate) },
            { label: 'Loan Amount', value: formatINR(loan.loanAmount) },
            { label: 'Monthly EMI', value: formatINR(loan.monthlyEMI) },
            { label: 'Loan Status', value: formatText(loan.loanStatus) },
          ],
        },
        {
          title: 'Pending Details',
          rows: [
            { label: 'Pending EMI Count', value: formatNumber(loan.pendingEMICount), icon: 'layers-outline' },
            { label: 'Pending EMI Amount', value: formatINR(loan.pendingEMI), icon: 'cash-outline' },
            { label: 'Approximate Pending Fine', value: formatINR(loan.approxPendingFine), icon: 'alert-circle-outline' },
            { label: 'Amount Paid', value: formatINR(amountPaid), icon: 'checkmark-circle-outline' },
            { label: 'Total EMI Amount Pending', value: formatINR(totalPending), icon: 'wallet-outline', emphasize: true },
          ],
        },
      ]
    : [];

  const isCompleted = assignment?.status === 'Completed';

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          activeOpacity={0.75}
          accessibilityLabel="Back to tasks"
        >
          <Ionicons name="arrow-back" size={22} color="#0F172A" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Task Details</Text>
        <View style={styles.headerSpacer} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563EB" />
          <Text style={styles.loadingText}>Loading task details...</Text>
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
        <View style={{ flex: 1 }}>
          <ScrollView contentContainerStyle={styles.scrollContent}>
            {sections.map((section) => (
              <View key={section.title} style={styles.card}>
                <Text style={styles.sectionTitle}>{section.title}</Text>
                {section.rows.map((row, idx) => (
                  <DetailRow
                    key={row.label}
                    label={row.label}
                    value={row.value}
                    icon={row.icon}
                    emphasize={row.emphasize}
                    isLast={idx === section.rows.length - 1}
                  />
                ))}
              </View>
            ))}

            {startError ? (
              <View style={styles.errorBanner}>
                <Ionicons name="alert-circle-outline" size={20} color="#DC2626" style={{ marginRight: 8 }} />
                <Text style={styles.errorBannerText}>{startError}</Text>
              </View>
            ) : null}
          </ScrollView>

          {!isCompleted ? (
            <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
              <TouchableOpacity
                style={[styles.startBtn, starting && styles.startBtnDisabled]}
                onPress={handleStartRecovery}
                disabled={starting}
                activeOpacity={0.85}
              >
                {starting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons name="navigate-outline" size={19} color="#FFFFFF" style={{ marginRight: 8 }} />
                    <Text style={styles.startBtnText}>Start Recovery</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          ) : null}
        </View>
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
    padding: 16,
    paddingBottom: 24,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 6,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#2563EB',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingVertical: 12,
    gap: 12,
  },
  rowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  rowLabelWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  rowIcon: {
    marginRight: 6,
  },
  rowLabel: {
    flexShrink: 1,
    fontSize: 13,
    color: '#64748B',
    fontWeight: '500',
  },
  rowLabelEmphasize: {
    color: '#0F172A',
    fontWeight: '700',
  },
  rowValue: {
    flex: 1.2,
    fontSize: 14,
    color: '#0F172A',
    fontWeight: '600',
    textAlign: 'right',
  },
  rowValueEmphasize: {
    color: '#DC2626',
    fontWeight: '800',
    fontSize: 15,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  errorBannerText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: '#DC2626',
  },
  footer: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  startBtn: {
    flexDirection: 'row',
    backgroundColor: '#7C3AED',
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startBtnDisabled: {
    opacity: 0.65,
  },
  startBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
});
