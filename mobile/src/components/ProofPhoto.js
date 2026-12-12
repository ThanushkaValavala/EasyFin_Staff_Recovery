import { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Image,
  Alert,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { toFileUri } from '../api';
import { persistPhoto, removePhoto } from '../utils/photoFiles';

export default function ProofPhoto({ photoUri, onChangePhoto, errorText, disabled }) {
  const [saving, setSaving] = useState(false);

  const takeProofPhoto = async () => {
    if (disabled || saving) return;
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        'Camera Permission Required',
        'Please allow camera access to capture the proof photo. Gallery uploads are not permitted.'
      );
      return;
    }

    const r = await ImagePicker.launchCameraAsync({
      quality: 0.6,
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: false,
    });

    if (!r.canceled && r.assets && r.assets[0] && r.assets[0].uri) {
      setSaving(true);
      try {
        const capturedUri = toFileUri(r.assets[0].uri);
        const persistedUri = await persistPhoto(capturedUri);
        const prevUri = photoUri;
        onChangePhoto && onChangePhoto(persistedUri);
        if (prevUri && prevUri !== persistedUri) {
          removePhoto(prevUri);
        }
      } finally {
        setSaving(false);
      }
    }
  };

  if (saving) {
    return (
      <View style={styles.savingBox}>
        <ActivityIndicator size="small" color="#2563EB" />
        <Text style={styles.savingText}>Saving photo...</Text>
      </View>
    );
  }

  if (photoUri) {
    return (
      <View style={styles.previewBox}>
        <Image source={{ uri: photoUri }} style={styles.previewImage} resizeMode="cover" />
        <TouchableOpacity
          style={styles.retakeBtn}
          onPress={takeProofPhoto}
          disabled={disabled}
          activeOpacity={0.8}
        >
          <Ionicons name="camera-reverse-outline" size={16} color="#2563EB" style={{ marginRight: 6 }} />
          <Text style={styles.retakeBtnText}>Retake</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View>
      {errorText ? (
        <View style={styles.errorBox}>
          <Ionicons name="alert-circle-outline" size={18} color="#DC2626" style={{ marginRight: 8, marginTop: 1 }} />
          <Text style={styles.errorText}>{errorText}</Text>
        </View>
      ) : null}
      <TouchableOpacity
        style={styles.cameraBtn}
        onPress={takeProofPhoto}
        disabled={disabled}
        activeOpacity={0.85}
      >
        <View style={styles.cameraIconBox}>
          <Ionicons name="camera" size={32} color="#2563EB" />
        </View>
        <Text style={styles.cameraBtnTitle}>Capture Photo Proof</Text>
        <Text style={styles.cameraBtnSub}>Camera only · Gallery upload not allowed</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  cameraBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: '#93C5FD',
    borderRadius: 14,
    padding: 22,
    alignItems: 'center',
  },
  cameraIconBox: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#EFF6FF',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 8,
  },
  cameraBtnTitle: { fontSize: 14, fontWeight: '700', color: '#1E40AF' },
  cameraBtnSub: { fontSize: 11, color: '#64748B', marginTop: 3 },
  previewBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  previewImage: { width: '100%', height: 190, borderRadius: 10 },
  retakeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
    paddingVertical: 7,
    paddingHorizontal: 14,
    backgroundColor: '#EFF6FF',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  retakeBtnText: { color: '#2563EB', fontSize: 13, fontWeight: '700' },
  savingBox: {
    backgroundColor: '#EFF6FF',
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#BFDBFE',
    flexDirection: 'row',
  },
  savingText: { fontSize: 14, fontWeight: '600', color: '#2563EB', marginLeft: 8 },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#FEF2F2',
    padding: 12,
    borderRadius: 10,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  errorText: { color: '#DC2626', fontSize: 13, fontWeight: '500', flex: 1, lineHeight: 18 },
});
