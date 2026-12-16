import { useCallback, useState } from 'react';
import {
  View,
  Text,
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

export default function AdminRecoveryTasksScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const loadTasks = useCallback(async () => {
    setError('');
    try {
      const res = await adminApiGet('/admin/recovery-tasks');
      setTasks(Array.isArray(res?.tasks) ? res.tasks : []);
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
          : e.message || 'Failed to load recovery tasks.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [navigation]);

  useFocusEffect(
    useCallback(() => {
      loadTasks();
    }, [loadTasks])
  );

  const handleRefresh = () => {
    setRefreshing(true);
    loadTasks();
  };

  const handleRetry = () => {
    setLoading(true);
    loadTasks();
  };

  const renderItem = ({ item }) => (
    <View style={styles.card}>
      <View style={styles.cardTopRow}>
        <View style={styles.avatarCircle}>
          <Ionicons name="person" size={20} color="#64748B" />
        </View>

        <View style={styles.verticalDivider} />

        <View style={styles.infoCol}>
          <Text style={styles.customerName} numberOfLines={2}>
            {item.name || '-'}
          </Text>
          <Text style={styles.loanIdText} numberOfLines={1}>
            Loan ID: {item.memberId || '-'}
          </Text>
        </View>
      </View>

      <View style={styles.actionsRow}>
        {/* Recovery Report */}
        <TouchableOpacity
          style={[styles.actionBtn, styles.statusBtn]}
          onPress={() =>
            navigation.navigate('AdminRecoveryStatus', {
              taskId: item._id,
              customerName: item.name || '',
              memberId: item.memberId || '',
            })
          }
          activeOpacity={0.75}
          accessibilityLabel="Recovery Report"
        >
          <Ionicons name="trending-up-outline" size={18} color="#16A34A" />
          <Text
            style={[styles.actionLabel, styles.statusLabel]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            Recovery Report
          </Text>
        </TouchableOpacity>

        {/* Loan Details */}
        <TouchableOpacity
          style={[styles.actionBtn, styles.loanBtn]}
          onPress={() => navigation.navigate('AdminLoanDetails', { taskId: item._id })}
          activeOpacity={0.75}
          accessibilityLabel="Loan Details"
        >
          <Ionicons name="document-text-outline" size={18} color="#2563EB" />
          <Text
            style={[styles.actionLabel, styles.loanLabel]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            Loan Details
          </Text>
        </TouchableOpacity>

        {/* Customer Details */}
        <TouchableOpacity
          style={[styles.actionBtn, styles.customerBtn]}
          onPress={() => navigation.navigate('AdminCustomerDetails', { taskId: item._id })}
          activeOpacity={0.75}
          accessibilityLabel="Customer Details"
        >
          <Ionicons name="person-outline" size={18} color="#7C3AED" />
          <Text
            style={[styles.actionLabel, styles.customerLabel]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            Customer Details
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );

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
        <Text style={styles.headerTitle}>Recovery Tasks</Text>
        <View style={styles.headerSpacer} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563EB" />
          <Text style={styles.loadingText}>Loading recovery tasks...</Text>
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
        <FlatList
          data={tasks}
          keyExtractor={(item) => String(item._id)}
          renderItem={renderItem}
          contentContainerStyle={[
            styles.listContent,
            tasks.length === 0 && styles.emptyListContent,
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
              <Text style={styles.emptyText}>No recovery tasks found</Text>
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
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 32,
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
    borderRadius: 16,
    paddingVertical: 16,
    paddingHorizontal: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatarCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#F1F5F9',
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
    marginRight: 10,
  },
  customerName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  loanIdText: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 4,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 8,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  actionBtn: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
  },
  actionLabel: {
    fontSize: 10,
    fontWeight: '600',
    textAlign: 'center',
    marginTop: 4,
  },
  statusBtn: {
    backgroundColor: '#F0FDF4',
    borderColor: '#BBF7D0',
  },
  statusLabel: {
    color: '#16A34A',
  },
  loanBtn: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
  },
  loanLabel: {
    color: '#2563EB',
  },
  customerBtn: {
    backgroundColor: '#F5F3FF',
    borderColor: '#DDD6FE',
  },
  customerLabel: {
    color: '#7C3AED',
  },
});
