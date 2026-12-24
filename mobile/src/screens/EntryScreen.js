import { useEffect, useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { warmUpServer } from '../api';

function decodeJwtPayload(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json = atob(padded);
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function isStoredTokenValid(token, expectedRole) {
  if (!token) return false;
  if (expectedRole === 'staff' && token === 'offline_demo_token') return true;
  const payload = decodeJwtPayload(token);
  if (!payload || !payload.exp) return false;
  if (payload.exp * 1000 <= Date.now()) return false;
  if (expectedRole === 'admin') {
    return payload.role === 'admin';
  }
  return payload.role !== 'admin';
}

export default function EntryScreen({ navigation }) {
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    warmUpServer();
    let mounted = true;

    async function checkAuth() {
      try {
        const staffToken = await SecureStore.getItemAsync('token');
        if (isStoredTokenValid(staffToken, 'staff')) {
          if (mounted) navigation.replace('MainTabs');
          return;
        }

        const adminToken = await SecureStore.getItemAsync('adminToken');
        if (isStoredTokenValid(adminToken, 'admin')) {
          if (mounted) navigation.replace('AdminDashboard');
          return;
        }
      } catch (_) {
        // Fall through to Entry buttons
      } finally {
        if (mounted) setChecking(false);
      }
    }

    checkAuth();
    return () => {
      mounted = false;
    };
  }, [navigation]);

  if (checking) {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#2563EB" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.topStrip}>
        <View style={styles.logoCircle}>
          <Ionicons name="shield-checkmark" size={44} color="#2563EB" />
        </View>
        <Text style={styles.title}>EasyFin Recovery</Text>
        <View style={styles.subtitleRow}>
          <View style={styles.subtitleLine} />
          <Text style={styles.subtitle}>Select Portal</Text>
          <View style={styles.subtitleLine} />
        </View>
      </View>

      <View style={styles.content}>
        <TouchableOpacity
          style={[styles.roleButton, styles.adminButton]}
          onPress={() => navigation.navigate('AdminLogin')}
          activeOpacity={0.85}
        >
          <View style={styles.iconWrapAdmin}>
            <Ionicons name="business" size={32} color="#1E40AF" />
          </View>
          <View style={styles.roleTextWrap}>
            <Text style={styles.roleTitle}>RECOVERY HEAD</Text>
            <Text style={styles.roleSub}>Branch administration portal</Text>
          </View>
          <Ionicons name="chevron-forward" size={24} color="#1E40AF" />
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.roleButton, styles.staffButton]}
          onPress={() => navigation.navigate('Login')}
          activeOpacity={0.85}
        >
          <View style={styles.iconWrapStaff}>
            <Ionicons name="people" size={32} color="#FFFFFF" />
          </View>
          <View style={styles.roleTextWrap}>
            <Text style={[styles.roleTitle, styles.staffTitle]}>STAFF</Text>
            <Text style={[styles.roleSub, styles.staffSub]}>Field recovery agent login</Text>
          </View>
          <Ionicons name="chevron-forward" size={24} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      <View style={styles.securityCard}>
        <Ionicons name="lock-closed-outline" size={14} color="#2563EB" style={{ marginRight: 6 }} />
        <Text style={styles.securityText}>
          Your access is securely verified through the EasyFin centralized system.
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    backgroundColor: '#EFF6FF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  safeArea: {
    flex: 1,
    backgroundColor: '#EFF6FF',
    justifyContent: 'space-between',
    paddingBottom: 28,
  },
  topStrip: {
    backgroundColor: '#DBEAFE',
    paddingTop: 44,
    paddingBottom: 36,
    alignItems: 'center',
    borderBottomLeftRadius: 36,
    borderBottomRightRadius: 36,
  },
  logoCircle: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: '#EFF6FF',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
    shadowColor: '#2563EB',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 4,
    borderWidth: 2,
    borderColor: '#BFDBFE',
  },
  title: {
    fontSize: 26,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: -0.5,
    marginBottom: 6,
  },
  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  subtitleLine: {
    flex: 1,
    maxWidth: 50,
    height: 1,
    backgroundColor: '#93C5FD',
  },
  subtitle: {
    fontSize: 13,
    color: '#1E40AF',
    fontWeight: '600',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  content: {
    paddingHorizontal: 20,
    gap: 18,
  },
  roleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 18,
    padding: 22,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 4,
  },
  adminButton: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#93C5FD',
  },
  staffButton: {
    backgroundColor: '#2563EB',
  },
  iconWrapAdmin: {
    width: 56,
    height: 56,
    borderRadius: 16,
    backgroundColor: '#DBEAFE',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 16,
  },
  iconWrapStaff: {
    width: 56,
    height: 56,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.2)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 16,
  },
  roleTextWrap: {
    flex: 1,
  },
  roleTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  roleSub: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '500',
  },
  staffTitle: {
    color: '#FFFFFF',
  },
  staffSub: {
    color: '#DBEAFE',
  },
  securityCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginHorizontal: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  securityText: {
    flex: 1,
    fontSize: 11,
    color: '#475569',
    fontWeight: '500',
    lineHeight: 16,
  },
});
