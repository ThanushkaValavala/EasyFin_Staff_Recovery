import { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity,
  ActivityIndicator, StyleSheet, KeyboardAvoidingView,
  Platform, ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { apiPost, warmUpServer } from '../api';

const BRANCH_OPTIONS = ['Branch 1', 'Branch 2'];

function isNetworkError(e) {
  if (!e) return false;
  if (e.isNetworkError) return true;
  const msg = e.message || '';
  return (
    msg === 'Network request failed' ||
    msg.includes('timeout') ||
    msg.includes('Timeout') ||
    msg.includes('AbortError') ||
    msg.includes('fetch') ||
    e.name === 'AbortError'
  );
}

function sanitisePhone(raw) {
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  }
  return digits.slice(0, 10);
}

export default function AdminLoginScreen({ navigation }) {
  useEffect(() => { warmUpServer(); }, []);

  const [branch, setBranch] = useState('');
  const [branchDropdownOpen, setBranchDropdownOpen] = useState(false);
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handlePhoneChange = (raw) => {
    setPhone(sanitisePhone(raw));
    setError('');
  };

  const handleLogin = async () => {
    setError('');
    if (!branch) {
      setError('Please select a branch.');
      return;
    }
    const trimmedPhone = phone.trim();
    if (trimmedPhone.length !== 10) {
      setError('Enter a 10-digit mobile number.');
      return;
    }
    if (!password) {
      setError('Enter your password.');
      return;
    }

    setLoading(true);
    try {
      const data = await apiPost('/admin/auth/login', {
        branch,
        phone: trimmedPhone,
        password,
      });
      await SecureStore.setItemAsync('adminToken', data.token);
      await SecureStore.setItemAsync('adminData', JSON.stringify(data.admin));
      navigation.replace('AdminDashboard');
    } catch (e) {
      if (isNetworkError(e)) {
        setError('Server is waking up or unreachable. Please try again.');
      } else {
        setError(e.message || 'Invalid credentials.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.topStrip}>
            <View style={styles.logoCircle}>
              <Ionicons name="shield-checkmark" size={42} color="#2563EB" />
            </View>
            <Text style={styles.title}>EasyFin Recovery</Text>
            <View style={styles.subtitleRow}>
              <View style={styles.subtitleLine} />
              <Text style={styles.subtitle}>Recovery Head Portal</Text>
              <View style={styles.subtitleLine} />
            </View>
          </View>

          <View style={styles.welcomeCard}>
            <Ionicons name="business-outline" size={22} color="#1E40AF" style={{ marginRight: 10 }} />
            <View style={{ flex: 1 }}>
              <Text style={styles.welcomeTitle}>Recovery Head Sign In</Text>
              <Text style={styles.welcomeSub}>
                Select your branch and sign in with your Recovery Head credentials.
              </Text>
            </View>
          </View>

          <View style={styles.formCard}>
            {/* Select Branch */}
            <Text style={styles.fieldLabel}>
              <Ionicons name="business-outline" size={13} color="#2563EB" /> {'  '}Select Branch
            </Text>
            <TouchableOpacity
              style={[styles.dropdownWrapper, branchDropdownOpen && styles.dropdownWrapperOpen]}
              onPress={() => setBranchDropdownOpen(!branchDropdownOpen)}
              activeOpacity={0.8}
            >
              <Ionicons name="business-outline" size={20} color="#64748B" style={styles.inputIcon} />
              <Text style={[styles.dropdownText, !branch && styles.dropdownPlaceholder]}>
                {branch || 'Select Branch'}
              </Text>
              <Ionicons
                name={branchDropdownOpen ? 'chevron-up' : 'chevron-down'}
                size={20}
                color="#64748B"
              />
            </TouchableOpacity>

            {branchDropdownOpen && (
              <View style={styles.dropdownMenu}>
                {BRANCH_OPTIONS.map((item) => (
                  <TouchableOpacity
                    key={item}
                    style={[
                      styles.dropdownItem,
                      branch === item && styles.dropdownItemSelected,
                    ]}
                    onPress={() => {
                      setBranch(item);
                      setBranchDropdownOpen(false);
                      setError('');
                    }}
                  >
                    <Text
                      style={[
                        styles.dropdownItemText,
                        branch === item && styles.dropdownItemTextSelected,
                      ]}
                    >
                      {item}
                    </Text>
                    {branch === item && (
                      <Ionicons name="checkmark-circle" size={18} color="#2563EB" />
                    )}
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {/* Mobile Number */}
            <Text style={styles.fieldLabel}>
              <Ionicons name="call-outline" size={13} color="#2563EB" /> {'  '}Mobile Number
            </Text>
            <View style={styles.inputWrapper}>
              <Ionicons name="call-outline" size={20} color="#64748B" style={styles.inputIcon} />
              <Text style={styles.dialCode}>+91</Text>
              <View style={styles.dialDivider} />
              <TextInput
                style={styles.input}
                placeholder="Enter 10-digit mobile number"
                placeholderTextColor="#94A3B8"
                keyboardType="number-pad"
                autoCorrect={false}
                maxLength={10}
                value={phone}
                onChangeText={handlePhoneChange}
              />
            </View>

            {/* Password */}
            <Text style={styles.fieldLabel}>
              <Ionicons name="lock-closed-outline" size={13} color="#2563EB" /> {'  '}Password
            </Text>
            <View style={styles.inputWrapper}>
              <Ionicons name="lock-closed-outline" size={20} color="#64748B" style={styles.inputIcon} />
              <TextInput
                style={styles.input}
                placeholder="Enter password"
                placeholderTextColor="#94A3B8"
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                value={password}
                onChangeText={(val) => {
                  setPassword(val);
                  setError('');
                }}
                onSubmitEditing={handleLogin}
              />
              <TouchableOpacity
                onPress={() => setShowPassword((prev) => !prev)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={20}
                  color="#64748B"
                />
              </TouchableOpacity>
            </View>

            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <TouchableOpacity
              style={[
                styles.primaryBtn,
                (!branch || phone.length !== 10 || !password) && styles.btnDisabled,
              ]}
              onPress={handleLogin}
              disabled={loading || !branch || phone.length !== 10 || !password}
            >
              {loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <View style={styles.btnInner}>
                  <Text style={styles.primaryBtnText}>Login</Text>
                  <Ionicons name="arrow-forward" size={18} color="#fff" style={{ marginLeft: 8 }} />
                </View>
              )}
            </TouchableOpacity>

            <TouchableOpacity style={styles.linkBtn} onPress={() => navigation.goBack()}>
              <Text style={styles.linkText}>← Back to Portal Selection</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.securityCard}>
            <Ionicons name="lock-closed-outline" size={14} color="#2563EB" style={{ marginRight: 6 }} />
            <Text style={styles.securityText}>
              Your access is securely verified through the EasyFin centralized system.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#EFF6FF' },
  flex: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 40,
  },
  topStrip: {
    backgroundColor: '#DBEAFE',
    paddingTop: 44,
    paddingBottom: 36,
    alignItems: 'center',
    borderBottomLeftRadius: 36,
    borderBottomRightRadius: 36,
    marginBottom: 20,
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
  welcomeCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#DBEAFE',
    borderRadius: 14,
    padding: 16,
    marginHorizontal: 20,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  welcomeTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1E40AF',
    marginBottom: 3,
  },
  welcomeSub: {
    fontSize: 13,
    color: '#1E40AF',
    fontWeight: '500',
    lineHeight: 19,
  },
  formCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 20,
    marginHorizontal: 20,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  dropdownWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#93C5FD',
    borderRadius: 12,
    marginBottom: 18,
    paddingHorizontal: 14,
    height: 54,
  },
  dropdownWrapperOpen: { borderColor: '#2563EB' },
  dropdownText: { flex: 1, fontSize: 15, color: '#0F172A', fontWeight: '500' },
  dropdownPlaceholder: { color: '#94A3B8' },
  dropdownMenu: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    marginTop: -10,
    marginBottom: 18,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 3,
  },
  dropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  dropdownItemSelected: { backgroundColor: '#EFF6FF' },
  dropdownItemText: { fontSize: 15, color: '#334155', fontWeight: '500' },
  dropdownItemTextSelected: { color: '#2563EB', fontWeight: '700' },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#93C5FD',
    borderRadius: 12,
    marginBottom: 18,
    paddingHorizontal: 14,
    height: 54,
  },
  inputIcon: { marginRight: 10 },
  dialCode: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1E40AF',
    marginRight: 8,
  },
  dialDivider: {
    width: 1,
    height: 22,
    backgroundColor: '#CBD5E1',
    marginRight: 10,
  },
  input: { flex: 1, fontSize: 16, color: '#0F172A', fontWeight: '500' },
  errorBox: {
    backgroundColor: '#FEF2F2',
    padding: 12,
    borderRadius: 8,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  errorText: { color: '#DC2626', fontSize: 13, fontWeight: '500', textAlign: 'center' },
  primaryBtn: {
    backgroundColor: '#2563EB',
    height: 54,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#2563EB',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 4,
  },
  btnDisabled: { opacity: 0.45 },
  btnInner: { flexDirection: 'row', alignItems: 'center' },
  primaryBtnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  linkBtn: { marginTop: 18, alignItems: 'center' },
  linkText: { color: '#2563EB', fontSize: 14, fontWeight: '600' },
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
