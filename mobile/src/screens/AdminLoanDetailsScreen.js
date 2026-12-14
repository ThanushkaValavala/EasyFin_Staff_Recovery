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

function DetailRow({ label, value, isLast = false, emphasize = false }) {
  return (
    <View style={[styles.row, !isLast && styles.rowBorder, emphasize && styles.rowEmphasize]}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, emphasize && styles.rowValueEmphasize]}>{value}</Text>
    </View>
  );
}

export default function AdminLoanDetailsScreen({ navigation, route }) {
  const insets = useSafeAreaInsets();
  const taskId = route?.params?.taskId;
  const [task, setTask] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDetails = useCallback(async () => {
    if (!taskId) {
      setError('Missing recovery task ID.');
      setLoading(false);
      return;
    }
    setError('');
    try {
      const res = await adminApiGet(`/admin/recovery-tasks/${taskId}`);
      setTask(res?.task || null);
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
          : e.message || 'Failed to load loan details.'
      );
    } finally {
      setLoading(false);
    }
  }, [navigation, taskId]);

  useFocusEffect(
    useCallback(() => {
      loadDetails();
    }, [loadDetails])
  );

  const handleRetry = () => {
    setLoading(true);
    loadDetails();
  };

  const sections = task
    ? [
        {
          title: 'Loan Summary',
          icon: 'document-text-outline',
          rows: [
            { label: 'Loan ID', value: formatText(task.memberId) },
            { label: 'Customer Name', value: formatText(task.name) },
            { label: 'Loan Date', value: formatDate(task.loanDate) },
            { label: 'Loan Amount', value: formatINR(task.loanAmount) },
            { label: 'Monthly EMI', value: formatINR(task.monthlyEMI) },
            { label: 'Loan Status', value: formatText(task.loanStatus) },
          ],
        },
        {
          title: 'Pending Details',
          icon: 'wallet-outline',
          rows: [
            { label: 'Pending EMI Count', value: formatNumber(task.pendingEMICount) },
            { label: 'Pending EMI', value: formatINR(task.pendingEMI) },
            { label: 'Approx. Pending Fine', value: formatINR(task.approxPendingFine) },
            { label: 'Approx. Pending Risk', value: formatINR(task.approxPendingRisk) },
            { label: 'Total Pending', value: formatINR(task.totalPending), emphasize: true },
          ],
        },
        {
          title: 'Payment & Collection',
          icon: 'receipt-outline',
          rows: [
            { label: 'Latest Collection Date', value: formatDate(task.latestCollectionDate) },
            { label: 'Last Payment Amount', value: formatINR(task.lastPaymentAmount) },
            { label: 'Payment Amount', value: formatINR(task.paymentAmount) },
            { label: 'Payment EMI', value: formatINR(task.paymentEMI) },
            { label: 'Fine', value: formatINR(task.fine) },
            { label: 'Payment Date', value: formatDate(task.paymentDate) },
            { label: 'Remarks', value: formatText(task.remarks) },
          ],
        },
      ]
    : [];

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
        <Text style={styles.headerTitle}>Loan Details</Text>
        <View style={styles.headerSpacer} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563EB" />
          <Text style={styles.loadingText}>Loading loan details...</Text>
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
          {sections.map((section) => (
            <View key={section.title} style={styles.card}>
              <View style={styles.sectionHeader}>
                <Ionicons name={section.icon} size={15} color="#2563EB" />
                <Text style={styles.sectionTitle}>{section.title}</Text>
              </View>
              <View style={styles.cardBody}>
                {section.rows.map((row, idx) => (
                  <DetailRow
                    key={row.label}
                    label={row.label}
                    value={row.value}
                    emphasize={row.emphasize}
                    isLast={idx === section.rows.length - 1}
                  />
                ))}
              </View>
            </View>
          ))}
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
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  sectionTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    color: '#2563EB',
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
  rowEmphasize: {
    backgroundColor: '#F8FAFC',
    marginHorizontal: -12,
    paddingHorizontal: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  rowLabel: {
    flex: 1,
    fontSize: 13,
    color: '#64748B',
    marginRight: 10,
  },
  rowValue: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: '#0F172A',
    textAlign: 'right',
  },
  rowValueEmphasize: {
    fontSize: 14,
    fontWeight: '800',
    color: '#1E40AF',
  },
});
