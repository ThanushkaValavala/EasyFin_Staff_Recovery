import { useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView,
  TextInput, Image, Alert, ActivityIndicator,
  KeyboardAvoidingView, Platform, Keyboard,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import { useAudioRecorder, AudioModule, createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { apiUploadFile, apiPost, apiUploadFiles, apiGet, toFileUri } from '../api';
import { formatDistance, formatDuration } from '../utils/geo';
import { savePendingSession, copyRecordingToCache } from '../utils/offlineStore';
import { persistPhoto, fileExists, removePhoto } from '../utils/photoFiles';
import { checkHasNumbers } from '../utils/speedometerCheck';
import {
  VOICE_NOTES_ENABLED,
  ROUTE_SNAPSHOT_ENABLED,
  SPEECH_TO_TEXT_ENABLED,
  SPEEDOMETER_ENABLED,
} from '../config/features';
import SpeechToEnglish, { appendRemarksText } from '../components/SpeechToEnglish';
import RecoveryFormModal from '../components/RecoveryFormModal';
import DateCalendar from '../components/DateCalendar';
import {
  useKeyboardInset,
  scrollInputIntoView,
  estimateCaretOffsetY,
} from '../utils/keyboardInset';
import {
  INITIAL_RECOVERY_FORM_DRAFT,
  computeCompleteScreenState,
  formatRs,
  formatShortDate,
  isValidDateKey,
} from '../utils/recoveryForm';

const MapsModule = ROUTE_SNAPSHOT_ENABLED ? require('react-native-maps') : null;

if (!Object.prototype.hasOwnProperty.call(File.prototype, 'type')) {
  Object.defineProperty(File.prototype, 'type', {
    get() {
      if (this._type) return this._type;
      const ext = (this.extension || '').toLowerCase();
      if (ext === '.m4a' || ext === '.mp4') return 'audio/mp4';
      if (ext === '.aac') return 'audio/aac';
      if (ext === '.mp3') return 'audio/mpeg';
      if (ext === '.wav') return 'audio/wav';
      if (ext === '.caf') return 'audio/x-caf';
      if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
      if (ext === '.png') return 'image/png';
      if (ext === '.webp') return 'image/webp';
      return 'application/octet-stream';
    },
    set(v) {
      this._type = v;
    },
    configurable: true,
  });
}

function isNetworkError(e) {
  if (!e) return false;
  if (e.isNetworkError) return true;
  const msg = e.message || '';
  return (
    msg === 'Network request failed' ||
    msg.includes('timeout') ||
    msg.includes('Timeout') ||
    e.status === 503 ||
    e.status === 502 ||
    e.name === 'AbortError'
  );
}

function isFileSystemError(e) {
  const msg = String(e?.message || e || '');
  return /FileSystem|FileNotFoundException|ENOENT|EACCES|EPERM|open failed|no such file|java\.io\./i.test(msg);
}

function formatGeocodedAddress(a) {
  if (!a || typeof a !== 'object') return '';
  const isDiv = (s) => !s || typeof s !== 'string' || s.toLowerCase().includes('division');

  const street = (a.street && typeof a.street === 'string' && !isDiv(a.street)) ? a.street.trim() : '';
  const name = (a.name && typeof a.name === 'string' && !isDiv(a.name) && a.name.trim() !== street) ? a.name.trim() : '';
  const sublocality = (a.sublocality && typeof a.sublocality === 'string' && !isDiv(a.sublocality)) ? a.sublocality.trim()
    : (a.district && typeof a.district === 'string' && !isDiv(a.district)) ? a.district.trim()
    : (!isDiv(a.subregion) && a.subregion) ? a.subregion.trim() : '';
  const city = (a.city && typeof a.city === 'string' && !isDiv(a.city)) ? a.city.trim() : '';
  const region = (a.region && typeof a.region === 'string' && !isDiv(a.region)) ? a.region.trim() : '';
  const postalCode = (a.postalCode && typeof a.postalCode === 'string' && /^[0-9a-zA-Z\s-]+$/.test(a.postalCode.trim())) ? a.postalCode.trim() : '';

  const parts = [];
  if (name) parts.push(name);
  if (street && !parts.includes(street)) parts.push(street);
  if (sublocality && !parts.includes(sublocality)) parts.push(sublocality);
  if (city && !parts.includes(city)) parts.push(city);
  if (region && !parts.includes(region)) parts.push(region);
  if (postalCode && !parts.includes(postalCode)) parts.push(postalCode);

  return parts.join(', ');
}

async function describe(p) {
  if (!p || typeof p.latitude !== 'number' || typeof p.longitude !== 'number') return '';
  try {
    const r = await Location.reverseGeocodeAsync({ latitude: p.latitude, longitude: p.longitude });
    if (r && r[0]) {
      const text = formatGeocodedAddress(r[0]);
      if (text) return text;
    }
  } catch (e) {}
  return `${p.latitude}, ${p.longitude}`;
}

async function getReadableAddress(p) {
  if (!p || typeof p.latitude !== 'number' || typeof p.longitude !== 'number') return '';
  try {
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('timeout')), 5000)
    );
    const geocodePromise = Location.reverseGeocodeAsync({
      latitude: p.latitude,
      longitude: p.longitude,
    });
    const r = await Promise.race([geocodePromise, timeoutPromise]);
    if (r && r[0]) {
      return formatGeocodedAddress(r[0]);
    }
  } catch (e) { }
  return '';
}

/** Format seconds as mm:ss */
function fmtRecordTime(secs) {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const MAX_VISIT_REMARKS_LENGTH = 1000;
const MAX_RECORD_SECONDS = 180; // 3 minutes

const VOICE_RECORDING_OPTIONS = {
  extension: '.m4a',
  sampleRate: 44100,
  numberOfChannels: 1,
  bitRate: 64000,
  android: {
    outputFormat: 'mpeg4',
    audioEncoder: 'aac',
  },
  ios: {
    outputFormat: 'aac ',
    audioQuality: 64, // Medium quality
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  web: {
    mimeType: 'audio/mp4',
    bitsPerSecond: 64000,
  },
};

/**
 * VoiceRecorder component
 * States: idle → recording → recorded → (can re-record or play)
 * Props:
 *   onRecorded(uri, durationSeconds) — called when a recording is finalized
 *   onCleared() — called when recording is cleared
 */
function VoiceRecorder({ onRecorded, onCleared }) {
  const audioRecorder = useAudioRecorder(VOICE_RECORDING_OPTIONS);
  const [recorderState, setRecorderState] = useState('idle'); // idle | recording | recorded
  const [recordedUri, setRecordedUri] = useState(null);
  const [recordedDuration, setRecordedDuration] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [permDenied, setPermDenied] = useState(false);
  const [playerState, setPlayerState] = useState('stopped'); // stopped | playing
  const timerRef = useRef(null);
  const playerRef = useRef(null);

  // cleanup on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (playerRef.current) {
        try {
          playerRef.current.pause();
          playerRef.current.remove();
        } catch (_) {}
        playerRef.current = null;
      }
    };
  }, []);

  const startRecording = async () => {
    // Request permission only on tap Record
    const status = await AudioModule.requestRecordingPermissionsAsync();
    if (!status.granted) {
      setPermDenied(true);
      return;
    }
    setPermDenied(false);
    try {
      if (playerRef.current) {
        try {
          playerRef.current.pause();
          playerRef.current.remove();
        } catch (_) {}
        playerRef.current = null;
      }
      setPlayerState('stopped');

      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        shouldRouteThroughEarpiece: false,
      });

      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
      setRecorderState('recording');
      setElapsed(0);
      timerRef.current = setInterval(() => {
        setElapsed((prev) => {
          const next = prev + 1;
          if (next >= MAX_RECORD_SECONDS) {
            stopRecording();
          }
          return next;
        });
      }, 1000);
    } catch (err) {
      Alert.alert('Recording Error', err.message || 'Could not start recording.');
    }
  };

  const stopRecording = async () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    try {
      const uri = await audioRecorder.stop();
      // Switch audio mode to playback immediately
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
        shouldRouteThroughEarpiece: false,
      });

      // Save as voice.m4a with explicit audio/mp4 type in cache
      const normalizedUri = toFileUri(uri);
      let finalUri = normalizedUri;
      if (normalizedUri) {
        try {
          const src = new File(normalizedUri);
          const target = new File(Paths.cache, 'voice.m4a');
          if (target.exists) {
            try { target.delete(); } catch (_) {}
          }
          await src.copy(target);
          finalUri = toFileUri(target.uri) || target.uri;
        } catch (_) {
          finalUri = normalizedUri;
        }
      }

      const dur = elapsed;
      setRecordedUri(finalUri);
      setRecordedDuration(dur);
      setRecorderState('recorded');
      onRecorded && onRecorded(finalUri, dur);
    } catch (err) {
      Alert.alert('Recording Error', err.message || 'Could not stop recording.');
      setRecorderState('idle');
    }
  };

  const reRecord = async () => {
    // Clear previous
    setRecordedUri(null);
    setRecordedDuration(0);
    setElapsed(0);
    setRecorderState('idle');
    setPlayerState('stopped');
    if (playerRef.current) {
      try {
        playerRef.current.pause();
        playerRef.current.remove();
      } catch (_) {}
      playerRef.current = null;
    }
    onCleared && onCleared();
  };

  const playRecording = async () => {
    const localUri = toFileUri(recordedUri);
    if (!localUri) return;
    if (playerState === 'playing') {
      // pause playback
      if (playerRef.current) {
        try {
          playerRef.current.pause();
        } catch (_) {}
      }
      setPlayerState('stopped');
      return;
    }
    try {
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
        shouldRouteThroughEarpiece: false,
      });

      if (playerRef.current) {
        try {
          playerRef.current.remove();
        } catch (_) {}
        playerRef.current = null;
      }

      const player = createAudioPlayer(localUri);
      playerRef.current = player;
      player.addListener('playbackStatusUpdate', (status) => {
        if (status.didJustFinish) {
          setPlayerState('stopped');
          player.seekTo(0).catch(() => {});
        }
      });
      player.play();
      setPlayerState('playing');
    } catch (err) {
      Alert.alert('Playback Error', err.message || 'Could not play recording.');
    }
  };

  if (permDenied) {
    return (
      <View style={recStyles.permDeniedBox}>
        <Ionicons name="mic-off-outline" size={22} color="#DC2626" style={{ marginRight: 8 }} />
        <Text style={recStyles.permDeniedText}>Microphone permission denied. Use the text option below.</Text>
      </View>
    );
  }

  if (recorderState === 'idle') {
    return (
      <TouchableOpacity style={recStyles.recordBtn} onPress={startRecording} activeOpacity={0.85}>
        <Ionicons name="mic-outline" size={22} color="#FFFFFF" style={{ marginRight: 8 }} />
        <Text style={recStyles.recordBtnText}>Record Voice Note</Text>
      </TouchableOpacity>
    );
  }

  if (recorderState === 'recording') {
    return (
      <View style={recStyles.recordingBox}>
        <View style={recStyles.recordingIndicator}>
          <View style={recStyles.recordingDot} />
          <Text style={recStyles.recordingLabel}>Recording</Text>
          <Text style={recStyles.recordingTimer}>{fmtRecordTime(elapsed)} / {fmtRecordTime(MAX_RECORD_SECONDS)}</Text>
        </View>
        <TouchableOpacity style={recStyles.stopBtn} onPress={stopRecording} activeOpacity={0.85}>
          <Ionicons name="stop-circle-outline" size={22} color="#FFFFFF" style={{ marginRight: 8 }} />
          <Text style={recStyles.stopBtnText}>Stop</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // recorded
  return (
    <View style={recStyles.recordedBox}>
      <Ionicons name="checkmark-circle" size={20} color="#059669" style={{ marginRight: 8 }} />
      <Text style={recStyles.recordedDur}>Voice note: {fmtRecordTime(recordedDuration)}</Text>
      <View style={recStyles.recordedActions}>
        <TouchableOpacity style={recStyles.playBtn} onPress={playRecording} activeOpacity={0.8}>
          <Ionicons name={playerState === 'playing' ? 'pause-outline' : 'play-outline'} size={18} color="#2563EB" />
          <Text style={recStyles.playBtnText}>{playerState === 'playing' ? 'Pause' : 'Play'}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={recStyles.reRecordBtn} onPress={reRecord} activeOpacity={0.8}>
          <Ionicons name="refresh-outline" size={16} color="#64748B" />
          <Text style={recStyles.reRecordBtnText}>Re-record</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const recStyles = StyleSheet.create({
  recordBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#DC2626', borderRadius: 12, paddingVertical: 14,
    paddingHorizontal: 20,
  },
  recordBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  recordingBox: {
    backgroundColor: '#FEF2F2', borderRadius: 12, padding: 14,
    borderWidth: 1, borderColor: '#FCA5A5',
  },
  recordingIndicator: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  recordingDot: {
    width: 10, height: 10, borderRadius: 5, backgroundColor: '#DC2626', marginRight: 8,
  },
  recordingLabel: { fontSize: 13, fontWeight: '700', color: '#DC2626', flex: 1 },
  recordingTimer: { fontSize: 13, fontWeight: '700', color: '#7F1D1D' },
  stopBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#7F1D1D', borderRadius: 10, paddingVertical: 10,
  },
  stopBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  recordedBox: {
    flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap',
    backgroundColor: '#F0FDF4', borderRadius: 12, padding: 12,
    borderWidth: 1, borderColor: '#BBF7D0', gap: 8,
  },
  recordedDur: { fontSize: 13, fontWeight: '600', color: '#15803D', flex: 1 },
  recordedActions: { flexDirection: 'row', gap: 10 },
  playBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 10, paddingVertical: 6, backgroundColor: '#EFF6FF',
    borderRadius: 8, borderWidth: 1, borderColor: '#BFDBFE',
  },
  playBtnText: { fontSize: 12, color: '#2563EB', fontWeight: '700' },
  reRecordBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 10, paddingVertical: 6, backgroundColor: '#F8FAFC',
    borderRadius: 8, borderWidth: 1, borderColor: '#E2E8F0',
  },
  reRecordBtnText: { fontSize: 12, color: '#64748B', fontWeight: '600' },
  permDeniedBox: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#FEF2F2',
    borderRadius: 10, padding: 12, borderWidth: 1, borderColor: '#FCA5A5',
  },
  permDeniedText: { fontSize: 13, color: '#DC2626', fontWeight: '500', flex: 1 },
});

// ─────────────────────────────────────────────────────────────────────────────

export default function CompleteScreen({ route, navigation }) {
  const {
    session,
    distanceMeters: dist,
    gpsTrackingFailed,
    durationSeconds,
    movingSeconds,
    idleSeconds,
    unknownSeconds,
    startLocation,
    endLocation,
    transportMode,
    vehicleNumber,
    startPhotoUri,
    allPoints,
    plannedNames: routePlannedNames,
  } = route.params || {};

  const sessionId = (session && (session.sessionId || session._id)) || `SESS-${Date.now()}`;
  const rawMode = (transportMode || session?.vehicleType || 'WALK').toUpperCase();

  // Speedometer photos are bypassed when SPEEDOMETER_ENABLED is false
  const needsEndPhoto = SPEEDOMETER_ENABLED && (rawMode === 'BIKE' || rawMode === 'CAR');

  // Pre-fill names from plannedNames (Person to meet from StartRecovery)
  const initialNames = (() => {
    const src = routePlannedNames || session?.plannedNames || [];
    const cleaned = src.slice(0, 5).map((n) => n || '').filter((n) => n.trim().length > 0);
    if (cleaned.length > 0) return cleaned;
    if (session?.customerName && String(session.customerName).trim()) {
      return [String(session.customerName).trim()];
    }
    return [''];
  })();

  const [photo, setPhoto] = useState(null);
  const photoRef = useRef(null);
  const updatePhoto = (nextUri) => {
    photoRef.current = nextUri;
    setPhoto(nextUri);
  };
  const [proofPhoto, setProofPhoto] = useState(null);
  const proofPhotoRef = useRef(null);
  const updateProofPhoto = (nextUri) => {
    proofPhotoRef.current = nextUri;
    setProofPhoto(nextUri);
  };
  const [checkingPhoto, setCheckingPhoto] = useState(false);
  const [speedometerFailedTries, setSpeedometerFailedTries] = useState(0);
  const [speedometerCheckError, setSpeedometerCheckError] = useState('');
  const [photoMissingError, setPhotoMissingError] = useState('');
  const [proofPhotoMissingError, setProofPhotoMissingError] = useState('');
  const [speedometerSkippedReason, setSpeedometerSkippedReason] = useState(null);
  const [lastSpeedometerPhoto, setLastSpeedometerPhoto] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [startText, setStartText] = useState('Locating...');
  const [endText, setEndText] = useState('Locating...');
  const startAddressRef = useRef('');
  const endAddressRef = useRef('');
  const done = useRef(false);
  const scrollViewRef = useRef(null);
  const mapRef = useRef(null);
  const keyboardHeight = useKeyboardInset();
  const focusedInputRef = useRef(null);
  const focusedFieldRef = useRef(null);
  const nameInputRefs = useRef({});
  const remarksInputRef = useRef(null);
  const remarksBoxHeightRef = useRef(0);
  const remarksSelectionEndRef = useRef(null);
  const scrollYRef = useRef(0);

  const takeRouteSnapshot = async () => {
    if (!ROUTE_SNAPSHOT_ENABLED) return null;
    try {
      if (!mapRef.current) return null;
      const pts = Array.isArray(allPoints)
        ? allPoints.filter((p) => p && typeof p.latitude === 'number' && typeof p.longitude === 'number')
        : [];
      if (pts.length === 0) return null;

      const coords = pts.map((p) => ({ latitude: p.latitude, longitude: p.longitude }));
      if (mapRef.current.fitToCoordinates && coords.length > 0) {
        mapRef.current.fitToCoordinates(coords, {
          edgePadding: { top: 40, right: 40, bottom: 40, left: 40 },
          animated: false,
        });
        await new Promise((r) => setTimeout(r, 400));
      }

      if (mapRef.current.takeSnapshot) {
        const uri = await mapRef.current.takeSnapshot({
          width: 800,
          format: 'jpg',
          quality: 0.85,
          result: 'file',
        });
        return uri;
      }
    } catch (e) {
      console.warn('[CompleteScreen] takeRouteSnapshot error:', e.message);
    }
    return null;
  };

  // ── Customer visited / not visited ────────────────────────────────────────
  const [customerMet, setCustomerMet] = useState(null); // null | true | false

  // ── Visited: editable names ───────────────────────────────────────────────
  const [visitedNames, setVisitedNames] = useState(initialNames);

  // ── Visited: voice note ───────────────────────────────────────────────────
  const [voiceUri, setVoiceUri] = useState(null);
  const [voiceDuration, setVoiceDuration] = useState(0);

  // ── Not visited: voice note OR typed reason ───────────────────────────────
  const [notMetVoiceUri, setNotMetVoiceUri] = useState(null);
  const [notMetVoiceDuration, setNotMetVoiceDuration] = useState(0);
  const [showTypedReason, setShowTypedReason] = useState(false);
  const [notMetReason, setNotMetReason] = useState('');
  const [visitRemarks, setVisitRemarks] = useState('');
  const [remarksOverflowNote, setRemarksOverflowNote] = useState('');
  const visitRemarksRef = useRef('');
  visitRemarksRef.current = visitRemarks;
  const [metAt, setMetAt] = useState('');

  const handleRemarksChange = (val) => {
    visitRemarksRef.current = val;
    if (remarksOverflowNote) setRemarksOverflowNote('');
    setVisitRemarks(val);
  };

  const handleSpeechText = (incomingText) => {
    const res = appendRemarksText(visitRemarksRef.current, incomingText, MAX_VISIT_REMARKS_LENGTH);
    visitRemarksRef.current = res.nextText;
    setVisitRemarks(res.nextText);
    setRemarksOverflowNote(
      res.truncated
        ? `Remarks reached the ${MAX_VISIT_REMARKS_LENGTH}-character limit and extra text was trimmed.`
        : ''
    );
  };

  // ── Recovery form popup & Not Visited follow-up calendar state ────────────
  const [formModalVisible, setFormModalVisible] = useState(false);
  const [formDraft, setFormDraft] = useState({ ...INITIAL_RECOVERY_FORM_DRAFT });
  const [recoveryForm, setRecoveryForm] = useState(null);
  const [nextFollowUpDate, setNextFollowUpDate] = useState('');
  const [followUpCalendarOpen, setFollowUpCalendarOpen] = useState(false);

  const scrollFocusedIntoView = (kbHeight, inputEl, fieldKey) => {
    if (!inputEl || kbHeight <= 0) return;
    const options = { scrollY: scrollYRef.current };
    if (fieldKey === 'remarks' && remarksBoxHeightRef.current > 0) {
      options.caretOffsetY = estimateCaretOffsetY(
        visitRemarksRef.current,
        remarksSelectionEndRef.current,
        remarksBoxHeightRef.current
      );
    }
    requestAnimationFrame(() => {
      scrollInputIntoView(scrollViewRef, inputEl, kbHeight, 24, options);
    });
  };

  useEffect(() => {
    if (keyboardHeight > 0 && focusedInputRef.current) {
      scrollFocusedIntoView(keyboardHeight, focusedInputRef.current, focusedFieldRef.current);
    }
  }, [keyboardHeight]);

  const handleInputFocus = (inputEl, fieldKey) => {
    focusedInputRef.current = inputEl;
    focusedFieldRef.current = fieldKey;
    if (keyboardHeight > 0) {
      scrollFocusedIntoView(keyboardHeight, inputEl, fieldKey);
    }
  };

  const handleInputBlur = (inputEl) => {
    if (focusedInputRef.current === inputEl) {
      focusedInputRef.current = null;
      focusedFieldRef.current = null;
    }
  };

  useEffect(() => {
    describe(startLocation).then(setStartText);
    describe(endLocation).then(setEndText);
    getReadableAddress(startLocation).then((addr) => {
      startAddressRef.current = addr || '';
    });
    getReadableAddress(endLocation).then((addr) => {
      endAddressRef.current = addr || '';
    });
  }, []);

  useEffect(
    () =>
      navigation.addListener('beforeRemove', (e) => {
        if (done.current) return;
        e.preventDefault();
        Alert.alert(
          'Complete Recovery Session',
          needsEndPhoto
            ? 'Please capture the ending speedometer photo and submit your visit outcome to finish.'
            : 'Please submit your visit outcome to finish this recovery.'
        );
      }),
    [navigation, needsEndPhoto]
  );

  const takeEndingPhoto = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera Permission Required', 'Camera access is required to capture the ending speedometer image. Gallery uploads are not permitted.');
      return;
    }
    const r = await ImagePicker.launchCameraAsync({
      quality: 0.6,
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: false,
    });
    if (!r.canceled && r.assets && r.assets[0] && r.assets[0].uri) {
      const capturedUri = toFileUri(r.assets[0].uri);
      setCheckingPhoto(true);
      setSpeedometerCheckError('');
      try {
        const checkRes = await checkHasNumbers(capturedUri);
        if (checkRes.ok) {
          const persistedUri = await persistPhoto(capturedUri);
          const prevPhoto = photoRef.current;
          updatePhoto(persistedUri);
          if (prevPhoto && prevPhoto !== persistedUri) removePhoto(prevPhoto);
          setPhotoMissingError('');
          setSpeedometerCheckError('');
          setSpeedometerFailedTries(0);
          setLastSpeedometerPhoto(null);
          setSpeedometerSkippedReason(checkRes.skipped ? (checkRes.reason || 'error') : null);
        } else {
          const prevPhoto = photoRef.current;
          updatePhoto(null);
          if (prevPhoto) removePhoto(prevPhoto);
          setPhotoMissingError('');
          setSpeedometerSkippedReason(null);
          const nextTries = speedometerFailedTries + 1;
          setSpeedometerFailedTries(nextTries);
          setLastSpeedometerPhoto(capturedUri);
          setSpeedometerCheckError('No numbers found in the photo. Take a clear photo showing the speedometer numbers.');
        }
      } catch (err) {
        // Technical failure must never block
        const persistedUri = await persistPhoto(capturedUri);
        const prevPhoto = photoRef.current;
        updatePhoto(persistedUri);
        if (prevPhoto && prevPhoto !== persistedUri) removePhoto(prevPhoto);
        setPhotoMissingError('');
        setSpeedometerCheckError('');
        setSpeedometerFailedTries(0);
        setLastSpeedometerPhoto(null);
        let reason = 'error';
        if (err && typeof err.name === 'string' && err.name && err.name !== 'Error' && /^[A-Za-z0-9_]+$/.test(err.name)) {
          reason = err.name;
        }
        setSpeedometerSkippedReason(reason);
      } finally {
        setCheckingPhoto(false);
      }
    }
  };

  const useAnyway = async () => {
    if (lastSpeedometerPhoto) {
      const resolved = toFileUri(lastSpeedometerPhoto);
      setLastSpeedometerPhoto(null);
      const persistedUri = await persistPhoto(resolved);
      const prevPhoto = photoRef.current;
      updatePhoto(persistedUri);
      if (prevPhoto && prevPhoto !== persistedUri) removePhoto(prevPhoto);
      setPhotoMissingError('');
      setSpeedometerCheckError('');
      setSpeedometerFailedTries(0);
      setSpeedometerSkippedReason(null);
    }
  };

  const takeProofPhoto = async () => {
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          'Camera Permission Required',
          'Camera access is required to capture the proof of recovery photo. Gallery uploads are not permitted.'
        );
        return;
      }
      const r = await ImagePicker.launchCameraAsync({
        quality: 0.6,
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false,
        // Camera only — no gallery
      });
      if (!r.canceled && r.assets && r.assets[0] && r.assets[0].uri) {
        const capturedUri = toFileUri(r.assets[0].uri);
        const persistedUri = await persistPhoto(capturedUri);
        const prevPhoto = proofPhotoRef.current;
        updateProofPhoto(persistedUri);
        if (prevPhoto && prevPhoto !== persistedUri) removePhoto(prevPhoto);
        setProofPhotoMissingError('');
      }
    } catch (err) {
      Alert.alert('Camera Error', err?.message || 'Could not capture proof photo. Please try again.');
    }
  };

  // ── Visited name helpers ──────────────────────────────────────────────────
  const setVisitedName = (idx, val) => {
    setVisitedNames((prev) => {
      const next = [...prev];
      next[idx] = val;
      return next;
    });
  };
  const addAnotherName = () => {
    if (visitedNames.length < 5) setVisitedNames((prev) => [...prev, '']);
  };
  const removeVisitedName = (idx) => {
    setVisitedNames((prev) => prev.filter((_, i) => i !== idx));
  };

  // ── Validation ────────────────────────────────────────────────────────────
  const trimmedRemarks = visitRemarks.trim();
  const hasValidNames = customerMet === true && visitedNames.some((n) => n.trim().length > 0);
  const hasEndPhoto = !needsEndPhoto || Boolean(toFileUri(photo));
  const hasProofPhoto = Boolean(toFileUri(proofPhoto));
  const photoCheckIdle = !checkingPhoto;
  const optionChosen = customerMet !== null;
  const remarksValid = trimmedRemarks.length > 0;

  const {
    canFillForm,
    canEndRecovery,
    missingText: missingValidationText,
  } = computeCompleteScreenState({
    submitting,
    checkingPhoto,
    needsEndPhoto,
    hasEndPhoto,
    customerMet,
    visitedNames,
    visitRemarks,
    recoveryForm,
    nextFollowUpDate,
    needsProofPhoto: true,
    hasProofPhoto,
  });

  const getMissingValidationText = () => missingValidationText;

  const handleFinishSuccess = () => {
    done.current = true;
    Alert.alert(
      'Recovery Completed',
      'The recovery session has been successfully saved to the server.',
      [{ text: 'OK', onPress: () => navigation.reset({ index: 1, routes: [{ name: 'MainTabs' }, { name: 'Tasks' }] }) }]
    );
  };

  const completeRecovery = async () => {
    if (!visitRemarks.trim()) {
      Alert.alert('Remarks Required', 'Please enter visit remarks.');
      return;
    }
    if (customerMet === null) {
      Alert.alert('Required', 'Please select Visited or Not visited.');
      return;
    }
    const finalPhoto = toFileUri(photo);
    if (needsEndPhoto && !finalPhoto) {
      Alert.alert('Ending Photo Required', 'Please capture the ending speedometer image.');
      return;
    }
    if (customerMet === true) {
      const filled = visitedNames.filter((n) => n.trim()).length;
      if (filled === 0) {
        Alert.alert('Names Required', 'Please enter at least one name for Visited.');
        return;
      }
      if (!recoveryForm) {
        Alert.alert('Form Required', 'Please fill and submit the recovery form.');
        return;
      }
    } else if (!isValidDateKey(nextFollowUpDate)) {
      Alert.alert('Next Follow-up Date Required', 'Please select Next Follow-up Date using the calendar.');
      return;
    }

    const finalProofPhoto = toFileUri(proofPhoto);
    if (!finalProofPhoto) {
      Alert.alert('Proof Photo Required', 'Please capture a proof of recovery photo using the camera.');
      return;
    }
    if (!fileExists(finalProofPhoto)) {
      updateProofPhoto(null);
      setProofPhotoMissingError('The proof of recovery photo is no longer on this phone. Please retake it.');
      return;
    }
    setProofPhotoMissingError('');
    const rawVoiceUri = VOICE_NOTES_ENABLED ? (customerMet ? voiceUri : notMetVoiceUri) : null;
    const activeVoiceUri = toFileUri(rawVoiceUri);
    const activeVoiceDuration = VOICE_NOTES_ENABLED ? (customerMet ? voiceDuration : notMetVoiceDuration) : 0;

    if (VOICE_NOTES_ENABLED) {
      if (customerMet === false) {
        if (!visitRemarks.trim() && !notMetReason.trim()) {
          if (!activeVoiceUri) {
            Alert.alert('Recording not found', 'Recording not found, please record again');
            return;
          }
        }
      }
      if (customerMet === true && rawVoiceUri != null && !activeVoiceUri) {
        Alert.alert('Recording not found', 'Recording not found, please record again');
        return;
      }
    }

    if (needsEndPhoto && !fileExists(finalPhoto)) {
      updatePhoto(null);
      setSpeedometerSkippedReason(null);
      setPhotoMissingError('The speedometer photo is no longer on this phone. Please retake it.');
      return;
    }
    setPhotoMissingError('');

    setSubmitting(true);
    const end = endLocation || {};

    // ── Route Map Snapshot ──────────────────────────────────────────────────
    let routeSnapshotUri = null;
    if (ROUTE_SNAPSHOT_ENABLED) {
      try {
        routeSnapshotUri = await takeRouteSnapshot();
      } catch (snapErr) {
        console.warn('[CompleteScreen] Snapshot generation error:', snapErr.message);
        routeSnapshotUri = null;
      }

      if (routeSnapshotUri) {
        try {
          await apiUploadFile(
            `/recovery/sessions/${sessionId}/evidence`,
            { kind: 'ROUTE' },
            'photo',
            routeSnapshotUri
          );
        } catch (uploadErr) {
          console.warn('[CompleteScreen] Route snapshot upload error (will continue):', uploadErr.message);
        }
      }
    }

    let sAddr = startAddressRef.current;
    if (!sAddr && startLocation) {
      try {
        sAddr = await getReadableAddress(startLocation);
        startAddressRef.current = sAddr || '';
      } catch (e) { }
    }
    let eAddr = endAddressRef.current;
    if (!eAddr && (endLocation || end)) {
      try {
        eAddr = await getReadableAddress(endLocation || end);
        endAddressRef.current = eAddr || '';
      } catch (e) { }
    }
    sAddr = sAddr || '';
    eAddr = eAddr || '';

    const startLat = startLocation?.latitude ?? null;
    const startLng = startLocation?.longitude ?? null;
    const startAcc = startLocation?.accuracy ?? null;
    const endLat = endLocation?.latitude ?? end?.latitude ?? null;
    const endLng = endLocation?.longitude ?? end?.longitude ?? null;
    const endAcc = endLocation?.accuracy ?? end?.accuracy ?? null;

    const startLocPayload = startLocation ? {
      latitude: startLat,
      longitude: startLng,
      accuracy: startAcc || 0,
      startLatitude: startLat,
      startLongitude: startLng,
      startAccuracy: startAcc || 0,
    } : null;

    const endLocPayload = {
      latitude: endLat || 0,
      longitude: endLng || 0,
      accuracy: endAcc || 0,
      endLatitude: endLat,
      endLongitude: endLng,
      endAccuracy: endAcc || 0,
    };

    const customerNames = customerMet ? visitedNames.filter((n) => n.trim()).map((n) => n.trim()) : [];
    const finalRemarks = visitRemarks.trim().slice(0, MAX_VISIT_REMARKS_LENGTH);
    const finalNotMetReason = customerMet === false ? finalRemarks : null;

    // Build base remarks string for NLP (keep legacy field for backend compat)
    const remarksText = finalRemarks || (customerMet
      ? (customerNames.length > 0 ? `Visited: ${customerNames.join(', ')}` : 'Visited customer')
      : (finalNotMetReason || 'Not visited customer'));

    try {
      let nlpDetailsStr = '';
      try {
        // nlpDetails summarization — graceful no-op if summarize is unavailable
        nlpDetailsStr = '';
      } catch (_e) { }

      // Multipart upload with mandatory proofPhoto (plus optional endPhoto / voice)
      const fields = {
        customerId: route.params?.customerId || session?.customerRefId || '',
        customerRefId: route.params?.customerId || session?.customerRefId || '',
        remarks: remarksText,
        visitRemarks: finalRemarks,
        customerMet: String(customerMet),
        customerNames: JSON.stringify(customerNames),
        metAt: metAt.trim() || '',
        notMetReason: customerMet ? '' : (finalNotMetReason || ''),
        nextFollowUpDate: customerMet === false ? nextFollowUpDate : '',
        distanceMeters: String(Math.round(dist || 0)),
        durationSeconds: String(Math.round(durationSeconds || 0)),
        movingSeconds: movingSeconds != null ? String(Math.round(movingSeconds)) : '',
        idleSeconds: idleSeconds != null ? String(Math.round(idleSeconds)) : '',
        unknownSeconds: unknownSeconds != null ? String(Math.round(unknownSeconds)) : '',
        startAddress: sAddr,
        endAddress: eAddr,
        startLocation: startLocPayload ? JSON.stringify(startLocPayload) : '',
        endLocation: JSON.stringify(endLocPayload),
        startLatitude: startLat != null ? String(startLat) : '',
        startLongitude: startLng != null ? String(startLng) : '',
        startAccuracy: startAcc != null ? String(startAcc) : '',
        endLatitude: endLat != null ? String(endLat) : '',
        endLongitude: endLng != null ? String(endLng) : '',
        endAccuracy: endAcc != null ? String(endAcc) : '',
        nlpDetails: nlpDetailsStr,
        voiceDurationSeconds: activeVoiceUri ? String(activeVoiceDuration) : '',
        recoveryForm: customerMet === true && recoveryForm ? JSON.stringify(recoveryForm) : '',
      };

      const filesMap = {
        proofPhoto: finalProofPhoto,
      };
      if (needsEndPhoto && finalPhoto) filesMap.endPhoto = finalPhoto;
      if (activeVoiceUri) filesMap.voice = activeVoiceUri;

      await apiUploadFiles(`/recovery/sessions/${sessionId}/finish`, fields, filesMap);

      if (activeVoiceUri && sessionId) {
        try {
          await copyRecordingToCache(sessionId, activeVoiceUri);
        } catch (_) {}
      }

      if (photoRef.current) {
        removePhoto(photoRef.current);
      }
      if (proofPhotoRef.current) {
        removePhoto(proofPhotoRef.current);
      }
      handleFinishSuccess();
    } catch (e) {
      if (e.status === 409) {
        // Already finished — treat as success (idempotent)
        if (photoRef.current) {
          removePhoto(photoRef.current);
        }
        if (proofPhotoRef.current) {
          removePhoto(proofPhotoRef.current);
        }
        handleFinishSuccess();
        return;
      }

      if (isNetworkError(e)) {
        if (needsEndPhoto && !fileExists(finalPhoto)) {
          updatePhoto(null);
          setSpeedometerSkippedReason(null);
          setPhotoMissingError('The speedometer photo is no longer on this phone. Please retake it.');
          return;
        }
        if (!fileExists(finalProofPhoto)) {
          updateProofPhoto(null);
          setProofPhotoMissingError('The proof of recovery photo is no longer on this phone. Please retake it.');
          return;
        }
        // Save offline, sync later
        try {
          await savePendingSession({
            deviceSessionId: session?.deviceSessionId || sessionId,
            sessionId: session?.sessionId || sessionId,
            agentId: session?.agentId,
            staffId: session?.staffId,
            assignmentId: session?.assignmentId,
            customerId: session?.customerId,
            customerRefId: route.params?.customerId || session?.customerRefId || '',
            customerName: route.params?.customer?.customerName || session?.customerName || '',
            area: route.params?.area || session?.area || '',
            loanId: session?.loanId,
            plannedLocation: route.params?.plannedLocation || session?.plannedLocation || null,
            plannedPersonCount: route.params?.plannedPersonCount || session?.plannedPersonCount || 1,
            plannedNames: route.params?.plannedNames || session?.plannedNames || [],
            startTime: session?.startTime || session?.startedAt || new Date().toISOString(),
            endTime: new Date().toISOString(),
            status: 'COMPLETED',
            transportMode: rawMode,
            vehicleType: rawMode,
            vehicleNumber: vehicleNumber || session?.vehicleNumber || '',
            durationSeconds: Math.round(durationSeconds || 0),
            distanceMeters: Math.round(dist || 0),
            movingSeconds: movingSeconds != null ? Math.round(movingSeconds) : null,
            idleSeconds: idleSeconds != null ? Math.round(idleSeconds) : null,
            unknownSeconds: unknownSeconds != null ? Math.round(unknownSeconds) : null,
            startAddress: sAddr,
            endAddress: eAddr,
            remarks: remarksText,
            rawRemarks: remarksText,
            visitRemarks: finalRemarks,
            nlpSummary: '',
            nlpCategory: '',
            nlpDetails: '',
            startLocation: startLocPayload || startLocation || session?.startLocation || null,
            endLocation: endLocPayload || end || null,
            startLatitude: startLat,
            startLongitude: startLng,
            startAccuracy: startAcc,
            endLatitude: endLat,
            endLongitude: endLng,
            endAccuracy: endAcc,
            startPhotoUri: needsEndPhoto ? (toFileUri(startPhotoUri || session?.startPhotoUri) || null) : null,
            endPhotoUri: needsEndPhoto ? (finalPhoto || null) : null,
            proofPhotoUri: finalProofPhoto || null,
            routePhotoUri: ROUTE_SNAPSHOT_ENABLED ? (routeSnapshotUri || null) : null,
            voiceUri: activeVoiceUri || null,
            voiceDurationSeconds: activeVoiceUri ? activeVoiceDuration : null,
            customerMet,
            customerNames,
            metAt: metAt.trim() || null,
            notMetReason: customerMet ? null : (finalNotMetReason || null),
            nextFollowUpDate: customerMet === false ? nextFollowUpDate : '',
            recoveryForm: customerMet === true ? recoveryForm : null,
            points: allPoints || [],
            _syncStatus: 'PENDING',
          });

          done.current = true;
          Alert.alert(
            'Saved Offline',
            'Network is unavailable. Your recovery has been saved on this device and will automatically sync to the server when connection is restored.',
            [{ text: 'OK', onPress: () => navigation.reset({ index: 1, routes: [{ name: 'MainTabs' }, { name: 'Tasks' }] }) }]
          );
        } catch (saveErr) {
          const msg = isFileSystemError(saveErr)
            ? 'Could not save recovery locally because a file could not be read.'
            : 'Could not save recovery locally: ' + (saveErr.message || 'Storage error');
          Alert.alert('Error', msg);
        }
      } else if (!e?.status && isFileSystemError(e)) {
        if (needsEndPhoto && !fileExists(finalPhoto)) {
          updatePhoto(null);
          setSpeedometerSkippedReason(null);
          setPhotoMissingError('The speedometer photo is no longer on this phone. Please retake it.');
        } else if (!fileExists(finalProofPhoto)) {
          updateProofPhoto(null);
          setProofPhotoMissingError('The proof of recovery photo is no longer on this phone. Please retake it.');
        } else {
          Alert.alert('Submission Error', 'Could not read the photo or recording file on this phone. Please retake and try again.');
        }
      } else {
        Alert.alert('Submission Error', e.message || 'Could not complete the recovery. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const modeIcon = rawMode === 'BIKE' ? 'bicycle-outline' : rawMode === 'CAR' ? 'car-outline' : rawMode === 'OTHER' ? 'bus-outline' : 'walk-outline';
  const modeColor = rawMode === 'BIKE' || rawMode === 'CAR' ? '#7C3AED' : rawMode === 'OTHER' ? '#0284C7' : '#059669';

  return (
    <KeyboardAvoidingView
      style={styles.keyboardAvoid}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        ref={scrollViewRef}
        style={styles.container}
        contentContainerStyle={{
          padding: 20,
          paddingBottom: Platform.OS !== 'ios' && keyboardHeight > 0 ? Math.max(120, keyboardHeight + 24) : 120,
        }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onScroll={(e) => {
          scrollYRef.current = e?.nativeEvent?.contentOffset?.y || 0;
        }}
        scrollEventThrottle={16}
      >
        {/* ── HEADER ─────────────────────────────────────────────────────── */}
        <View style={styles.header}>
          <Text style={styles.title}>Recovery Completion</Text>
          <Text style={styles.subtitle}>Review session summary and submit your visit outcome</Text>
        </View>

        {/* ── TRIP SUMMARY CARD ──────────────────────────────────────────── */}
        <View style={styles.summaryCard}>
          <View style={styles.summaryCardHeader}>
            <Text style={styles.summaryCardTitle}>TRIP SUMMARY</Text>
            <View style={[styles.modePill, { backgroundColor: modeColor + '18', borderColor: modeColor + '55' }]}>
              <Ionicons name={modeIcon} size={13} color={modeColor} style={{ marginRight: 4 }} />
              <Text style={[styles.modePillText, { color: modeColor }]}>{rawMode}</Text>
            </View>
          </View>

          <View style={styles.metricsRow}>
            <View style={styles.metricBox}>
              <Ionicons name="time-outline" size={20} color="#2563EB" />
              <Text style={styles.metricValue}>{formatDuration(durationSeconds)}</Text>
              <Text style={styles.metricLabel}>Duration</Text>
            </View>
            <View style={styles.metricDivider} />
            <View style={styles.metricBox}>
              <Ionicons name="navigate-outline" size={20} color="#059669" />
              <Text style={styles.metricValue}>
                {gpsTrackingFailed && (!dist || dist === 0)
                  ? 'Unavailable'
                  : formatDistance(dist || 0)}
              </Text>
              <Text style={styles.metricLabel}>Distance</Text>
            </View>
            {vehicleNumber ? (
              <>
                <View style={styles.metricDivider} />
                <View style={styles.metricBox}>
                  <Ionicons name="car-outline" size={20} color="#7C3AED" />
                  <Text style={[styles.metricValue, { fontSize: 13 }]}>{vehicleNumber}</Text>
                  <Text style={styles.metricLabel}>Vehicle</Text>
                </View>
              </>
            ) : null}
          </View>

          <View style={styles.divider} />

          <View style={styles.locationRow}>
            <View style={[styles.locationDot, { backgroundColor: '#059669' }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.locLabel}>Start Location</Text>
              <Text style={styles.locValue} numberOfLines={2}>{startText}</Text>
            </View>
          </View>
          <View style={styles.locationConnector} />
          <View style={styles.locationRow}>
            <View style={[styles.locationDot, { backgroundColor: '#DC2626' }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.locLabel}>End Location</Text>
              <Text style={styles.locValue} numberOfLines={2}>{endText}</Text>
            </View>
          </View>
        </View>

        {/* ── ENDING SPEEDOMETER (BIKE/CAR ONLY, BYPASSED WHEN DISABLED) ── */}
        {SPEEDOMETER_ENABLED ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>
              {needsEndPhoto ? 'Ending Speedometer Image *' : 'Ending Speedometer Image'}
            </Text>
            {!needsEndPhoto ? (
              <View style={styles.naCard}>
                <Ionicons name="checkmark-circle" size={20} color="#059669" style={{ marginRight: 8 }} />
                <Text style={styles.naText}>
                  Not required for {rawMode === 'WALK' ? 'Walking' : 'Other'} mode
                </Text>
              </View>
            ) : checkingPhoto ? (
              <View style={styles.checkingBox}>
                <ActivityIndicator size="small" color="#2563EB" />
                <Text style={styles.checkingText}>Checking photo...</Text>
              </View>
            ) : photo ? (
              <View style={styles.previewBox}>
                <Image source={{ uri: photo }} style={styles.previewImage} resizeMode="cover" />
                {speedometerSkippedReason ? (
                  <Text style={styles.speedometerSkippedText}>
                    Number check could not run ({speedometerSkippedReason}). Photo accepted.
                  </Text>
                ) : null}
                <TouchableOpacity style={styles.retakeBtn} onPress={takeEndingPhoto}>
                  <Ionicons name="camera-reverse-outline" size={16} color="#2563EB" style={{ marginRight: 6 }} />
                  <Text style={styles.retakeBtnText}>Retake Photo</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View>
                {photoMissingError ? (
                  <View style={styles.speedometerErrorBox}>
                    <Ionicons name="alert-circle-outline" size={18} color="#DC2626" style={{ marginRight: 8, marginTop: 1 }} />
                    <Text style={styles.speedometerErrorText}>{photoMissingError}</Text>
                  </View>
                ) : null}

                {speedometerCheckError ? (
                  <View style={styles.speedometerErrorBox}>
                    <Ionicons name="alert-circle-outline" size={18} color="#DC2626" style={{ marginRight: 8, marginTop: 1 }} />
                    <Text style={styles.speedometerErrorText}>{speedometerCheckError}</Text>
                  </View>
                ) : null}

                {speedometerFailedTries >= 3 && lastSpeedometerPhoto ? (
                  <TouchableOpacity style={styles.useAnywayBtn} onPress={useAnyway} activeOpacity={0.85}>
                    <Ionicons name="checkmark-circle-outline" size={18} color="#15803D" style={{ marginRight: 6 }} />
                    <Text style={styles.useAnywayBtnText}>Use this photo anyway</Text>
                  </TouchableOpacity>
                ) : null}

                <TouchableOpacity style={styles.cameraBtn} onPress={takeEndingPhoto} activeOpacity={0.85}>
                  <View style={styles.cameraIconBox}>
                    <Ionicons name="camera" size={32} color="#2563EB" />
                  </View>
                  <Text style={styles.cameraBtnTitle}>Capture Ending Speedometer</Text>
                  <Text style={styles.cameraBtnSub}>Camera only · One photo required</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        ) : null}

        {/* ── 1. VOICE TRANSLATION / REMARKS (MANDATORY) ────────────────── */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>1. Voice Translation & Remarks *</Text>
          <View style={styles.outcomeSub}>
            {SPEECH_TO_TEXT_ENABLED ? (
              <SpeechToEnglish
                onText={handleSpeechText}
                disabled={submitting}
              />
            ) : null}

            <Text style={[styles.subLabel, { marginTop: SPEECH_TO_TEXT_ENABLED ? 14 : 0 }]}>Add remarks *</Text>
            <TextInput
              ref={remarksInputRef}
              style={styles.textArea}
              placeholder="Enter visit remarks..."
              placeholderTextColor="#94A3B8"
              multiline
              numberOfLines={4}
              maxLength={MAX_VISIT_REMARKS_LENGTH}
              value={visitRemarks}
              onChangeText={handleRemarksChange}
              onFocus={() => handleInputFocus(remarksInputRef, 'remarks')}
              onBlur={() => handleInputBlur(remarksInputRef)}
              onLayout={(e) => {
                const h = e?.nativeEvent?.layout?.height || 0;
                const grew = h > remarksBoxHeightRef.current && remarksBoxHeightRef.current > 0;
                remarksBoxHeightRef.current = h;
                if (grew && keyboardHeight > 0 && focusedFieldRef.current === 'remarks') {
                  scrollFocusedIntoView(keyboardHeight, remarksInputRef, 'remarks');
                }
              }}
              onContentSizeChange={() => {
                if (keyboardHeight > 0 && focusedFieldRef.current === 'remarks') {
                  scrollFocusedIntoView(keyboardHeight, remarksInputRef, 'remarks');
                }
              }}
              onSelectionChange={(e) => {
                const end = e?.nativeEvent?.selection?.end;
                const prevEnd = remarksSelectionEndRef.current;
                remarksSelectionEndRef.current = typeof end === 'number' ? end : null;
                if (
                  keyboardHeight > 0 &&
                  focusedFieldRef.current === 'remarks' &&
                  typeof end === 'number' &&
                  (prevEnd == null || end !== prevEnd)
                ) {
                  scrollFocusedIntoView(keyboardHeight, remarksInputRef, 'remarks');
                }
              }}
              textAlignVertical="top"
            />
            <Text style={styles.charCounter}>{visitRemarks.length} / {MAX_VISIT_REMARKS_LENGTH} characters</Text>
            <Text style={styles.remarksHint}>
              Spoken text is translated to English. Please check it before continuing.
            </Text>
            {remarksOverflowNote ? (
              <Text style={styles.remarksOverflowNote}>{remarksOverflowNote}</Text>
            ) : null}

            {VOICE_NOTES_ENABLED ? (
              <>
                <Text style={[styles.subLabel, { marginTop: 14 }]}>Voice note (optional)</Text>
                <VoiceRecorder
                  onRecorded={(uri, dur) => {
                    setVoiceUri(uri);
                    setVoiceDuration(dur);
                    setNotMetVoiceUri(uri);
                    setNotMetVoiceDuration(dur);
                  }}
                  onCleared={() => {
                    setVoiceUri(null);
                    setVoiceDuration(0);
                    setNotMetVoiceUri(null);
                    setNotMetVoiceDuration(0);
                  }}
                />
              </>
            ) : null}
          </View>
        </View>

        {/* ── 2. CUSTOMER VISITED / NOT VISITED ──────────────────────────── */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>2. Customer Visit Outcome *</Text>

          <View style={styles.metRow}>
            <TouchableOpacity
              style={[styles.metBtn, customerMet === true && styles.metBtnActive]}
              onPress={() => { setCustomerMet(true); }}
              activeOpacity={0.8}
            >
              <Ionicons name="checkmark-circle-outline" size={18}
                color={customerMet === true ? '#059669' : '#64748B'} style={{ marginRight: 6 }} />
              <Text style={[styles.metBtnText, customerMet === true && { color: '#059669' }]}>
                Visited the customer
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.metBtn, customerMet === false && styles.metBtnNotActive]}
              onPress={() => { setCustomerMet(false); }}
              activeOpacity={0.8}
            >
              <Ionicons name="close-circle-outline" size={18}
                color={customerMet === false ? '#DC2626' : '#64748B'} style={{ marginRight: 6 }} />
              <Text style={[styles.metBtnText, customerMet === false && { color: '#DC2626' }]}>
                Not visited the customer
              </Text>
            </TouchableOpacity>
          </View>

          {customerMet === true ? (
            <View style={styles.outcomeSub}>
              <Text style={styles.subLabel}>Names of persons visited *</Text>
              {visitedNames.map((name, idx) => (
                <View key={idx} style={styles.nameRow}>
                  <TextInput
                    ref={(el) => {
                      nameInputRefs.current[idx] = el;
                    }}
                    style={styles.nameInput}
                    placeholder={`Person ${idx + 1} name`}
                    placeholderTextColor="#94A3B8"
                    value={name}
                    onChangeText={(v) => setVisitedName(idx, v)}
                    onFocus={() => handleInputFocus(nameInputRefs.current[idx], 'name')}
                    onBlur={() => handleInputBlur(nameInputRefs.current[idx])}
                    autoCorrect={false}
                  />
                  {visitedNames.length > 1 ? (
                    <TouchableOpacity onPress={() => removeVisitedName(idx)} style={styles.removeNameBtn}>
                      <Ionicons name="close-circle" size={20} color="#94A3B8" />
                    </TouchableOpacity>
                  ) : null}
                </View>
              ))}
              {visitedNames.length < 5 ? (
                <TouchableOpacity style={styles.addNameBtn} onPress={addAnotherName} activeOpacity={0.7}>
                  <Ionicons name="add-circle-outline" size={16} color="#2563EB" style={{ marginRight: 6 }} />
                  <Text style={styles.addNameBtnText}>+ Add another name</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
        </View>

        {/* ── 3A. VISITED: EXISTING RECOVERY FORM ────────────────────────── */}
        {customerMet === true ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>3. Recovery Form *</Text>
            {recoveryForm ? (
              <View style={styles.formSubmittedBox}>
                <View style={styles.formSubmittedHeader}>
                  <View style={styles.formSubmittedTitleRow}>
                    <Ionicons name="checkmark-circle" size={18} color="#059669" style={{ marginRight: 6 }} />
                    <Text style={styles.formSubmittedTitle}>Form submitted</Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => setFormModalVisible(true)}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.editFormLink}>Edit form</Text>
                  </TouchableOpacity>
                </View>
                <Text style={styles.formSubmittedSummary}>
                  Visits: {recoveryForm.visitsCount} (met on {recoveryForm.visitsMetCount}) · Collected: {formatRs(recoveryForm.amountCollected)} · Next visit: {formatShortDate(recoveryForm.nextVisitDate)} · Promised: {formatRs(recoveryForm.promisedAmount)} · Address not found: {recoveryForm.addressNotFound ? 'Yes' : 'No'}
                </Text>
              </View>
            ) : (
              <>
                <TouchableOpacity
                  style={[styles.fillFormBtn, !canFillForm && styles.btnDisabled]}
                  onPress={() => setFormModalVisible(true)}
                  disabled={!canFillForm}
                  activeOpacity={0.85}
                >
                  <Ionicons name="document-text-outline" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
                  <Text style={styles.fillFormBtnText}>Fill form (required)</Text>
                </TouchableOpacity>
                {!canFillForm ? (
                  <Text style={styles.fieldHelperNote}>
                    {!remarksValid
                      ? 'Add remarks in step 1 to fill the recovery form.'
                      : 'Enter person name above to fill the recovery form.'}
                  </Text>
                ) : null}
              </>
            )}
          </View>
        ) : null}

        {/* ── 3B. NOT VISITED: NEXT FOLLOW-UP DATE (CALENDAR ONLY) ───────── */}
        {customerMet === false ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>3. Next Follow-up Date *</Text>
            <TouchableOpacity
              style={styles.dateField}
              onPress={() => {
                Keyboard.dismiss();
                setFollowUpCalendarOpen(true);
              }}
              activeOpacity={0.75}
            >
              <Ionicons
                name="calendar-outline"
                size={18}
                color={nextFollowUpDate ? '#2563EB' : '#64748B'}
                style={{ marginRight: 8 }}
              />
              <Text style={nextFollowUpDate ? styles.dateValueText : styles.datePlaceholder}>
                {nextFollowUpDate ? formatShortDate(nextFollowUpDate) : 'Tap to pick date'}
              </Text>
              <Ionicons name="chevron-down" size={16} color="#94A3B8" />
            </TouchableOpacity>
          </View>
        ) : null}

        {/* ── 4. MANDATORY PROOF OF RECOVERY PHOTO (BOTH OUTCOMES) ───────── */}
        {customerMet !== null ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>4. Upload a picture for proof of recovery *</Text>
            {proofPhoto ? (
              <View style={styles.previewBox}>
                <Image source={{ uri: proofPhoto }} style={styles.previewImage} resizeMode="cover" />
                <TouchableOpacity style={styles.retakeBtn} onPress={takeProofPhoto}>
                  <Ionicons name="camera-reverse-outline" size={16} color="#2563EB" style={{ marginRight: 6 }} />
                  <Text style={styles.retakeBtnText}>Retake Photo</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View>
                {proofPhotoMissingError ? (
                  <View style={styles.speedometerErrorBox}>
                    <Ionicons name="alert-circle-outline" size={18} color="#DC2626" style={{ marginRight: 8, marginTop: 1 }} />
                    <Text style={styles.speedometerErrorText}>{proofPhotoMissingError}</Text>
                  </View>
                ) : null}

                <TouchableOpacity style={styles.cameraBtn} onPress={takeProofPhoto} activeOpacity={0.85}>
                  <View style={styles.cameraIconBox}>
                    <Ionicons name="camera" size={32} color="#2563EB" />
                  </View>
                  <Text style={styles.cameraBtnTitle}>Capture Proof Photo</Text>
                  <Text style={styles.cameraBtnSub}>Camera only · Gallery selection not allowed</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        ) : null}

        {/* ── END RECOVERY BUTTON ──────────────────────────────────────────── */}
        <View style={styles.actionSection}>
          <TouchableOpacity
            style={[styles.completeBtn, !canEndRecovery && styles.btnDisabled]}
            onPress={completeRecovery}
            disabled={!canEndRecovery || submitting}
            activeOpacity={0.85}
          >
            {submitting ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <View style={styles.completeBtnContent}>
                <Ionicons name="checkmark-done-circle" size={22} color="#FFFFFF" style={{ marginRight: 8 }} />
                <Text style={styles.completeBtnText}>END RECOVERY</Text>
              </View>
            )}
          </TouchableOpacity>

          {photoMissingError ? (
            <View style={[styles.speedometerErrorBox, { marginTop: 10, marginBottom: 0 }]}>
              <Ionicons name="alert-circle-outline" size={18} color="#DC2626" style={{ marginRight: 8, marginTop: 1 }} />
              <Text style={styles.speedometerErrorText}>{photoMissingError}</Text>
            </View>
          ) : null}

          {!canEndRecovery ? (
            <Text style={styles.validationNote}>
              {getMissingValidationText()}
            </Text>
          ) : null}
        </View>

        {/* Hidden Map View for Route Map Snapshot (gated by ROUTE_SNAPSHOT_ENABLED) */}
        {ROUTE_SNAPSHOT_ENABLED && MapsModule ? (
          <View style={styles.hiddenMapContainer} pointerEvents="none">
            <MapsModule.default
              ref={mapRef}
              style={styles.hiddenMap}
              initialRegion={{
                latitude: Number(startLocation?.latitude || (allPoints && allPoints[0]?.latitude) || 0),
                longitude: Number(startLocation?.longitude || (allPoints && allPoints[0]?.longitude) || 0),
                latitudeDelta: 0.05,
                longitudeDelta: 0.05,
              }}
            >
              {Array.isArray(allPoints) && allPoints.length > 1 && MapsModule.Polyline ? (
                <MapsModule.Polyline
                  coordinates={allPoints.map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) }))}
                  strokeColor="#2563EB"
                  strokeWidth={4}
                />
              ) : null}
              {(startLocation || (allPoints && allPoints[0])) && MapsModule.Marker ? (
                <MapsModule.Marker
                  coordinate={{
                    latitude: Number(startLocation?.latitude || allPoints[0].latitude),
                    longitude: Number(startLocation?.longitude || allPoints[0].longitude),
                  }}
                  pinColor="green"
                />
              ) : null}
              {(endLocation || (allPoints && allPoints[allPoints.length - 1])) && MapsModule.Marker ? (
                <MapsModule.Marker
                  coordinate={{
                    latitude: Number(endLocation?.latitude || allPoints[allPoints.length - 1].latitude),
                    longitude: Number(endLocation?.longitude || allPoints[allPoints.length - 1].longitude),
                  }}
                  pinColor="red"
                />
              ) : null}
            </MapsModule.default>
          </View>
        ) : null}
      </ScrollView>

      <RecoveryFormModal
        visible={formModalVisible}
        draft={formDraft}
        onChangeDraft={setFormDraft}
        onSubmit={(val) => {
          setRecoveryForm(val);
          setFormModalVisible(false);
        }}
        onClose={() => setFormModalVisible(false)}
      />

      <DateCalendar
        visible={followUpCalendarOpen}
        selectedDate={nextFollowUpDate}
        title="Select Next Follow-up Date"
        onSelect={(dateKey) => {
          setNextFollowUpDate(dateKey);
          setFollowUpCalendarOpen(false);
        }}
        onClose={() => setFollowUpCalendarOpen(false)}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  hiddenMapContainer: {
    position: 'absolute',
    top: -9999,
    left: -9999,
    width: 800,
    height: 600,
    opacity: 0,
  },
  hiddenMap: {
    width: 800,
    height: 600,
  },
  keyboardAvoid: { flex: 1, backgroundColor: '#F8FAFC' },
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  header: { marginBottom: 18 },
  title: { fontSize: 22, fontWeight: '800', color: '#0F172A', letterSpacing: -0.3 },
  subtitle: { fontSize: 13, color: '#64748B', marginTop: 4, fontWeight: '500' },

  summaryCard: {
    backgroundColor: '#FFFFFF', borderRadius: 18, padding: 18,
    borderWidth: 1, borderColor: '#E2E8F0', marginBottom: 18,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04, shadowRadius: 8, elevation: 2,
  },
  summaryCardHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14,
  },
  summaryCardTitle: {
    fontSize: 11, fontWeight: '800', color: '#64748B', letterSpacing: 1, textTransform: 'uppercase',
  },
  modePill: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, borderWidth: 1,
  },
  modePillText: { fontSize: 11, fontWeight: '800' },
  metricsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', marginBottom: 14 },
  metricBox: { flex: 1, alignItems: 'center', gap: 4 },
  metricDivider: { width: 1, height: 40, backgroundColor: '#E2E8F0' },
  metricValue: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  metricLabel: { fontSize: 10, color: '#64748B', fontWeight: '600', textTransform: 'uppercase' },
  divider: { height: 1, backgroundColor: '#F1F5F9', marginVertical: 14 },
  locationRow: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 2 },
  locationDot: { width: 10, height: 10, borderRadius: 5, marginTop: 5, marginRight: 10, flexShrink: 0 },
  locationConnector: { width: 1, height: 14, backgroundColor: '#CBD5E1', marginLeft: 4.5, marginBottom: 2 },
  locLabel: { fontSize: 10, color: '#64748B', fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.3 },
  locValue: { fontSize: 12, color: '#334155', fontWeight: '500', marginTop: 1 },

  section: { marginBottom: 18 },
  sectionTitle: { fontSize: 14, fontWeight: '700', color: '#1E293B', marginBottom: 10 },

  naCard: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#F0FDF4', padding: 12, borderRadius: 10,
    borderWidth: 1, borderColor: '#BBF7D0',
  },
  naText: { fontSize: 13, color: '#15803D', fontWeight: '600' },

  cameraBtn: {
    backgroundColor: '#FFFFFF', borderWidth: 2, borderStyle: 'dashed',
    borderColor: '#93C5FD', borderRadius: 14, padding: 22,
    alignItems: 'center',
  },
  cameraIconBox: {
    width: 56, height: 56, borderRadius: 28, backgroundColor: '#EFF6FF',
    justifyContent: 'center', alignItems: 'center', marginBottom: 8,
  },
  cameraBtnTitle: { fontSize: 14, fontWeight: '700', color: '#1E40AF' },
  cameraBtnSub: { fontSize: 11, color: '#64748B', marginTop: 3 },

  previewBox: {
    backgroundColor: '#FFFFFF', borderRadius: 14, padding: 12,
    alignItems: 'center', borderWidth: 1, borderColor: '#E2E8F0',
  },
  previewImage: { width: '100%', height: 190, borderRadius: 10 },
  speedometerSkippedText: {
    color: '#64748B',
    fontSize: 12,
    marginTop: 8,
    textAlign: 'center',
  },
  retakeBtn: {
    flexDirection: 'row', alignItems: 'center', marginTop: 12,
    paddingVertical: 7, paddingHorizontal: 14,
    backgroundColor: '#EFF6FF', borderRadius: 8, borderWidth: 1, borderColor: '#BFDBFE',
  },
  retakeBtnText: { color: '#2563EB', fontSize: 13, fontWeight: '700' },

  checkingBox: {
    backgroundColor: '#EFF6FF', borderRadius: 14, padding: 24,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1.5,
    borderColor: '#BFDBFE', flexDirection: 'row',
  },
  checkingText: { fontSize: 14, fontWeight: '600', color: '#2563EB', marginLeft: 8 },
  speedometerErrorBox: {
    flexDirection: 'row', alignItems: 'flex-start',
    backgroundColor: '#FEF2F2', padding: 12, borderRadius: 10,
    marginBottom: 12, borderWidth: 1, borderColor: '#FCA5A5',
  },
  speedometerErrorText: { color: '#DC2626', fontSize: 13, fontWeight: '500', flex: 1, lineHeight: 18 },
  useAnywayBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#F0FDF4', borderWidth: 1.5, borderColor: '#86EFAC',
    borderRadius: 12, paddingVertical: 12, paddingHorizontal: 16, marginBottom: 12,
  },
  useAnywayBtnText: { color: '#15803D', fontSize: 14, fontWeight: '700' },

  // Customer visited buttons
  metRow: { gap: 10, marginBottom: 14 },
  metBtn: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#FFFFFF', borderRadius: 12, padding: 14,
    borderWidth: 1.5, borderColor: '#E2E8F0',
  },
  metBtnActive: { borderColor: '#059669', backgroundColor: '#F0FDF4' },
  metBtnNotActive: { borderColor: '#DC2626', backgroundColor: '#FEF2F2' },
  metBtnText: { fontSize: 14, fontWeight: '600', color: '#64748B' },

  outcomeSub: {
    backgroundColor: '#F8FAFC', borderRadius: 12, padding: 14,
    borderWidth: 1, borderColor: '#E2E8F0',
  },
  subLabel: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.3 },

  nameRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  nameInput: {
    flex: 1, backgroundColor: '#FFFFFF', borderWidth: 1.5, borderColor: '#E2E8F0',
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10,
    fontSize: 14, color: '#0F172A', fontWeight: '500',
  },
  removeNameBtn: { marginLeft: 8, padding: 4 },
  addNameBtn: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 6, marginBottom: 4,
  },
  addNameBtnText: { fontSize: 13, color: '#2563EB', fontWeight: '600' },

  typeInsteadLink: { marginTop: 10, alignSelf: 'center', paddingVertical: 4 },
  typeInsteadText: { fontSize: 13, color: '#2563EB', fontWeight: '600', textDecorationLine: 'underline' },

  textArea: {
    backgroundColor: '#FFFFFF', borderWidth: 1.5, borderColor: '#E2E8F0',
    borderRadius: 12, padding: 14, fontSize: 14, color: '#0F172A',
    minHeight: 100, fontWeight: '500',
  },
  charCounter: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '500',
    alignSelf: 'flex-end',
    marginTop: 4,
    marginBottom: 4,
  },
  remarksHint: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    lineHeight: 17,
  },
  remarksOverflowNote: {
    fontSize: 12,
    color: '#B45309',
    fontWeight: '600',
    marginTop: 4,
  },

  actionSection: { marginTop: 6, marginBottom: 20 },
  completeBtn: {
    backgroundColor: '#1D4ED8', height: 56, borderRadius: 14,
    justifyContent: 'center', alignItems: 'center',
    shadowColor: '#1D4ED8', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.28, shadowRadius: 10, elevation: 5,
  },
  completeBtnContent: { flexDirection: 'row', alignItems: 'center' },
  completeBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800', letterSpacing: 0.3 },
  btnDisabled: { opacity: 0.45, shadowOpacity: 0, elevation: 0 },
  validationNote: {
    fontSize: 12, color: '#64748B', textAlign: 'center', marginTop: 10,
    fontWeight: '500', lineHeight: 17,
  },
  fillFormBtn: {
    backgroundColor: '#0F766E', height: 50, borderRadius: 12,
    flexDirection: 'row', justifyContent: 'center', alignItems: 'center',
  },
  fillFormBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  formSubmittedBox: {
    backgroundColor: '#F0FDF4', borderRadius: 12, padding: 14,
    borderWidth: 1.5, borderColor: '#86EFAC',
  },
  formSubmittedHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginBottom: 6,
  },
  formSubmittedTitleRow: { flexDirection: 'row', alignItems: 'center' },
  formSubmittedTitle: { fontSize: 14, fontWeight: '800', color: '#15803D' },
  editFormLink: { fontSize: 13, fontWeight: '700', color: '#2563EB', textDecorationLine: 'underline' },
  formSubmittedSummary: { fontSize: 12, color: '#166534', lineHeight: 18, fontWeight: '500' },
  fieldHelperNote: { fontSize: 12, color: '#64748B', marginTop: 8, fontWeight: '500' },
  dateField: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  dateValueText: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: '#0F172A',
  },
  datePlaceholder: {
    flex: 1,
    fontSize: 15,
    fontWeight: '500',
    color: '#94A3B8',
  },
});
