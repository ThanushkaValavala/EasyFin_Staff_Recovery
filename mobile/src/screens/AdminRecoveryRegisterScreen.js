import { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { API_URL } from '../config';
import { downloadAndSaveAdminExport } from '../utils/pdfDownload';
import { openDownloadedExportFile } from '../utils/downloadNotifications';

export default function AdminRecoveryRegisterScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const [downloading, setDownloading] = useState(false);
  const [status, setStatus] = useState(null);
  const [savedFilename, setSavedFilename] = useState('');
  const [savedFile, setSavedFile] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const handleDownloadExcel = async () => {
    if (downloading) return;
    setDownloading(true);
    setStatus(null);
    setSavedFilename('');
    setSavedFile(null);
    setErrorMsg('');
    try {
      const [token, adminJson] = await Promise.all([
        SecureStore.getItemAsync('adminToken'),
        SecureStore.getItemAsync('adminData'),
      ]);

      let branchPart = 'Branch';
      if (adminJson) {
        try {
          const parsed = JSON.parse(adminJson);
          if (parsed?.branch) {
            branchPart = String(parsed.branch).replace(/\s+/g, '');
          }
        } catch (_) {}
      }

      const result = await downloadAndSaveAdminExport({
        url: `${API_URL}/admin/recovery-register/export.xlsx`,
        defaultFilename: `Recovery_Register_${branchPart}.xlsx`,
        magicType: 'xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        onAuthError: async () => {
          await SecureStore.deleteItemAsync('adminToken');
          await SecureStore.deleteItemAsync('adminData');
          navigation.reset({ index: 0, routes: [{ name: 'Entry' }] });
        },
      });

      if (!result?.authHandled) {
        const resolvedName = result?.filename || `Recovery_Register_${branchPart}.xlsx`;
        setSavedFilename(resolvedName);
        setSavedFile({
          uri: result?.uri || '',
          filename: resolvedName,
          mimeType: result?.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          notificationDenied: Boolean(result?.notificationDenied),
        });
        setStatus('success');
      }
    } catch (e) {
      console.warn('[AdminRecoveryRegister] Excel download failed:', e);
      setStatus('error');
      const msg = e?.message || 'Could not download Recovery Register.';
      setErrorMsg(
        msg === 'Network request failed'
          ? 'Unable to reach the server. Please check your connection and try again.'
          : msg
      );
    } finally {
      setDownloading(false);
    }
  };

  const handleOpenSavedFile = async () => {
    if (!savedFile?.uri) return;
    setErrorMsg('');
    try {
      await openDownloadedExportFile({
        uri: savedFile.uri,
        mimeType: savedFile.mimeType,
      });
    } catch (e) {
      setErrorMsg(e?.message || 'Could not open the downloaded Excel file.');
    }
  };

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          activeOpacity={0.75}
          accessibilityLabel="Back to Recovery Head Dashboard"
        >
          <Ionicons name="arrow-back" size={22} color="#0F172A" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Recovery Register</Text>
        <View style={styles.headerSpacer} />
      </View>

      <View style={styles.content}>
        <View style={styles.card}>
          <View style={styles.iconCircle}>
            <MaterialCommunityIcons name="file-excel-outline" size={34} color="#15803D" />
          </View>
          <Text style={styles.title}>Recovery Register</Text>
          <Text style={styles.description}>
            Download the complete customer recovery register containing agent assignments, visit outcomes, payment details and follow-up information for all four weeks.
          </Text>

          <TouchableOpacity
            style={[styles.downloadBtn, downloading && styles.downloadBtnDisabled]}
            onPress={handleDownloadExcel}
            disabled={downloading}
            activeOpacity={0.85}
          >
            {downloading ? (
              <>
                <ActivityIndicator size="small" color="#FFFFFF" style={{ marginRight: 8 }} />
                <Text style={styles.downloadBtnText}>Generating Excel...</Text>
              </>
            ) : (
              <>
                <Ionicons name="download-outline" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
                <Text style={styles.downloadBtnText}>Download Excel</Text>
              </>
            )}
          </TouchableOpacity>

          {status === 'success' ? (
            <View style={styles.feedbackBox}>
              <Text style={styles.successText}>
                {savedFilename
                  ? `Saved to Downloads: ${savedFilename}`
                  : 'Recovery Register Excel saved to Downloads.'}
              </Text>
              {savedFile?.notificationDenied && savedFile?.uri ? (
                <View style={styles.fallbackWrap}>
                  <Text style={styles.fallbackHint}>
                    Notifications are turned off. Tap Open File to view your workbook.
                  </Text>
                  <TouchableOpacity
                    style={styles.openFileBtn}
                    onPress={handleOpenSavedFile}
                    activeOpacity={0.85}
                  >
                    <Ionicons name="open-outline" size={16} color="#15803D" style={{ marginRight: 6 }} />
                    <Text style={styles.openFileBtnText}>Open File</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
              {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}
            </View>
          ) : status === 'error' || errorMsg ? (
            <Text style={styles.errorText}>{errorMsg}</Text>
          ) : null}
        </View>
      </View>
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
  content: {
    flex: 1,
    padding: 20,
    justifyContent: 'center',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    borderWidth: 1,
    borderColor: '#DCFCE7',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  iconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 10,
    textAlign: 'center',
  },
  description: {
    fontSize: 14,
    color: '#475569',
    textAlign: 'center',
    lineHeight: 21,
    marginBottom: 24,
  },
  downloadBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#15803D',
    borderRadius: 12,
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 18,
  },
  downloadBtnDisabled: {
    opacity: 0.65,
  },
  downloadBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  successText: {
    marginTop: 12,
    fontSize: 13,
    color: '#15803D',
    fontWeight: '600',
    textAlign: 'center',
  },
  feedbackBox: {
    width: '100%',
    alignItems: 'center',
  },
  fallbackWrap: {
    marginTop: 10,
    alignItems: 'center',
    width: '100%',
  },
  fallbackHint: {
    fontSize: 12,
    color: '#475569',
    textAlign: 'center',
    marginBottom: 8,
  },
  openFileBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#15803D',
    backgroundColor: '#DCFCE7',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  openFileBtnText: {
    color: '#15803D',
    fontSize: 13,
    fontWeight: '700',
  },
  errorText: {
    marginTop: 12,
    fontSize: 13,
    color: '#DC2626',
    fontWeight: '500',
    textAlign: 'center',
  },
});
