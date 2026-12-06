import { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  Linking,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAudioRecorder, AudioModule, setAudioModeAsync } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { apiUploadFiles, toFileUri } from '../api';

export const MAX_SPEECH_SECONDS = 30;
export const COUNTDOWN_SECONDS = 5;
export const MAX_SPEECH_RECORDINGS = 4;
export const SPEECH_CACHE_FILENAME = 'speech.m4a';

const SPEECH_RECORDING_OPTIONS = {
  extension: '.m4a',
  sampleRate: 44100,
  numberOfChannels: 1,
  bitRate: 48000,
  android: {
    outputFormat: 'mpeg4',
    audioEncoder: 'aac',
  },
  ios: {
    outputFormat: 'aac ',
    audioQuality: 64,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  web: {
    mimeType: 'audio/mp4',
    bitsPerSecond: 48000,
  },
};

function fmtSeconds(secs) {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Pure helper to append translated English text onto existing remarks on a new line,
 * respecting the maxLength character cap.
 */
export function appendRemarksText(existing, incoming, maxLength = 1000) {
  const current = String(existing || '');
  const addition = String(incoming || '').trim();

  if (!addition) {
    return { nextText: current, appended: false, truncated: false };
  }

  if (!current) {
    if (addition.length > maxLength) {
      return {
        nextText: addition.slice(0, maxLength),
        appended: true,
        truncated: true,
      };
    }
    return { nextText: addition, appended: true, truncated: false };
  }

  if (current.length >= maxLength) {
    return { nextText: current, appended: false, truncated: true };
  }

  const separator = current.endsWith('\n') ? '' : '\n';
  const combined = current + separator + addition;
  if (combined.length > maxLength) {
    return {
      nextText: combined.slice(0, maxLength),
      appended: true,
      truncated: true,
    };
  }

  return { nextText: combined, appended: true, truncated: false };
}

function getSpeechCacheFile() {
  return new File(Paths.cache, SPEECH_CACHE_FILENAME);
}

function deleteSpeechCacheFile(extraUri = null) {
  try {
    const target = getSpeechCacheFile();
    if (target.exists) {
      target.delete();
    }
  } catch (_) {}

  if (extraUri) {
    try {
      const normalized = toFileUri(extraUri);
      if (normalized) {
        const extra = new File(normalized);
        if (extra.exists) extra.delete();
      }
    } catch (_) {}
  }
}

export default function SpeechToEnglish({ onText, disabled = false }) {
  const audioRecorder = useAudioRecorder(SPEECH_RECORDING_OPTIONS);
  const [phase, setPhase] = useState('idle'); // idle | recording | translating
  const [elapsed, setElapsed] = useState(0);
  const [recordingCount, setRecordingCount] = useState(0);
  const [permState, setPermState] = useState('unknown'); // unknown | denied | permanently_denied
  const [errorMsg, setErrorMsg] = useState('');
  const [retryUri, setRetryUri] = useState(null);

  const timerRef = useRef(null);
  const stoppingRef = useRef(false);
  const mountedRef = useRef(true);
  const tempSourceUriRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      try {
        if (audioRecorder && audioRecorder.isRecording) {
          audioRecorder.stop().catch(() => {});
        }
      } catch (_) {}
      deleteSpeechCacheFile(tempSourceUriRef.current);
      tempSourceUriRef.current = null;
    };
  }, []);

  const clearTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const uploadSpeechFile = async (fileUri) => {
    if (!fileUri) {
      if (mountedRef.current) {
        setErrorMsg('Recording file could not be found. Please try recording again.');
        setPhase('idle');
      }
      return;
    }

    if (mountedRef.current) {
      setPhase('translating');
      setErrorMsg('');
    }

    try {
      const res = await apiUploadFiles('/recovery/transcribe', {}, { audio: fileUri });
      const text = res && typeof res.text === 'string' ? res.text.trim() : '';

      deleteSpeechCacheFile(tempSourceUriRef.current);
      tempSourceUriRef.current = null;

      if (!mountedRef.current) return;
      setRetryUri(null);
      setPhase('idle');

      if (!text) {
        setErrorMsg('No speech detected. Please try again or type below.');
        return;
      }

      setRecordingCount((c) => Math.min(c + 1, MAX_SPEECH_RECORDINGS));
      if (onText) {
        onText(text);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = (err && err.message) ? err.message : 'Could not translate speech.';
      setErrorMsg(msg);
      setRetryUri(fileUri);
      setPhase('idle');
    }
  };

  const stopRecording = async () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    clearTimer();

    try {
      const stopResult = await audioRecorder.stop();
      try {
        await setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
          shouldRouteThroughEarpiece: false,
        });
      } catch (_) {}

      const rawUri =
        (typeof stopResult === 'string' && stopResult) ||
        (stopResult && typeof stopResult === 'object' && (stopResult.url || stopResult.uri)) ||
        audioRecorder.uri;

      const normalizedUri = toFileUri(rawUri);
      if (!normalizedUri) {
        if (mountedRef.current) {
          setErrorMsg('Recording failed to save. Please try again.');
          setPhase('idle');
        }
        return;
      }

      tempSourceUriRef.current = normalizedUri;
      let uploadUri = normalizedUri;
      try {
        const src = new File(normalizedUri);
        const target = getSpeechCacheFile();
        if (target.exists) {
          try { target.delete(); } catch (_) {}
        }
        await src.copy(target);
        uploadUri = toFileUri(target.uri) || target.uri;
        if (normalizedUri !== uploadUri) {
          try { src.delete(); } catch (_) {}
          tempSourceUriRef.current = null;
        }
      } catch (_) {
        uploadUri = normalizedUri;
      }

      if (!mountedRef.current) {
        deleteSpeechCacheFile(uploadUri);
        return;
      }

      setRetryUri(uploadUri);
      await uploadSpeechFile(uploadUri);
    } catch (err) {
      if (mountedRef.current) {
        setErrorMsg((err && err.message) || 'Could not stop recording.');
        setPhase('idle');
      }
    } finally {
      stoppingRef.current = false;
    }
  };

  const startRecording = async () => {
    if (disabled || phase !== 'idle' || recordingCount >= MAX_SPEECH_RECORDINGS) {
      return;
    }

    setErrorMsg('');
    const status = await AudioModule.requestRecordingPermissionsAsync();
    if (!status.granted) {
      if (status.canAskAgain === false) {
        setPermState('permanently_denied');
      } else {
        setPermState('denied');
      }
      return;
    }
    setPermState('unknown');

    // Delete any previous local audio file when a new recording starts
    deleteSpeechCacheFile(tempSourceUriRef.current);
    tempSourceUriRef.current = null;
    setRetryUri(null);
    stoppingRef.current = false;

    try {
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        shouldRouteThroughEarpiece: false,
      });

      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();

      if (!mountedRef.current) return;
      setElapsed(0);
      setPhase('recording');

      let ticks = 0;
      clearTimer();
      timerRef.current = setInterval(() => {
        ticks += 1;
        if (mountedRef.current) {
          setElapsed(ticks);
        }
        if (ticks >= MAX_SPEECH_SECONDS) {
          stopRecording();
        }
      }, 1000);
    } catch (err) {
      if (mountedRef.current) {
        setErrorMsg((err && err.message) || 'Could not start recording.');
        setPhase('idle');
      }
    }
  };

  const handleRetry = () => {
    if (!retryUri || disabled || phase !== 'idle') return;
    const resolved = toFileUri(retryUri);
    if (!resolved) {
      setRetryUri(null);
      return;
    }
    try {
      const f = new File(resolved);
      if (!f.exists) {
        setRetryUri(null);
        setErrorMsg('Recording file is no longer available. Please record again.');
        return;
      }
    } catch (_) {}
    uploadSpeechFile(resolved);
  };

  const retryFileExists = (() => {
    if (!retryUri) return false;
    try {
      return new File(retryUri).exists;
    } catch (_) {
      return Boolean(retryUri);
    }
  })();

  const remaining = Math.max(0, MAX_SPEECH_SECONDS - elapsed);
  const showCountdown = phase === 'recording' && remaining <= COUNTDOWN_SECONDS && remaining > 0;
  const limitReached = recordingCount >= MAX_SPEECH_RECORDINGS;
  const activeRecordingNumber = Math.min(recordingCount + 1, MAX_SPEECH_RECORDINGS);

  if (permState === 'permanently_denied') {
    return (
      <View style={styles.permBox}>
        <View style={styles.permRow}>
          <Ionicons name="mic-off-outline" size={20} color="#DC2626" style={{ marginRight: 8 }} />
          <Text style={styles.permText}>Microphone access is off. Open Settings to allow it.</Text>
        </View>
        <TouchableOpacity
          style={styles.settingsBtn}
          onPress={() => Linking.openSettings()}
          activeOpacity={0.8}
        >
          <Ionicons name="settings-outline" size={16} color="#1D4ED8" style={{ marginRight: 6 }} />
          <Text style={styles.settingsBtnText}>Open Settings</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.wrapper}>
      {phase === 'recording' ? (
        <View style={styles.recordingBox}>
          <View style={styles.recordingHeader}>
            <View style={styles.recordingDot} />
            <Text style={styles.recordingTitle}>
              Recording {activeRecordingNumber} of {MAX_SPEECH_RECORDINGS}
            </Text>
            <Text style={styles.timerText}>
              {fmtSeconds(elapsed)} / {fmtSeconds(MAX_SPEECH_SECONDS)}
            </Text>
          </View>

          {showCountdown ? (
            <Text style={styles.countdownText}>
              Auto-stopping in {remaining}s...
            </Text>
          ) : null}

          <TouchableOpacity
            style={styles.stopBtn}
            onPress={stopRecording}
            activeOpacity={0.85}
          >
            <Ionicons name="stop-circle-outline" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
            <Text style={styles.stopBtnText}>Stop</Text>
          </TouchableOpacity>
        </View>
      ) : phase === 'translating' ? (
        <View style={styles.translatingBox}>
          <ActivityIndicator size="small" color="#1D4ED8" style={{ marginRight: 10 }} />
          <Text style={styles.translatingText}>Translating...</Text>
        </View>
      ) : (
        <View>
          <TouchableOpacity
            style={[
              styles.recordBtn,
              (disabled || limitReached) && styles.recordBtnDisabled,
            ]}
            onPress={startRecording}
            disabled={disabled || limitReached}
            activeOpacity={0.85}
          >
            <Ionicons
              name="mic-outline"
              size={20}
              color={disabled || limitReached ? '#94A3B8' : '#1D4ED8'}
              style={{ marginRight: 8 }}
            />
            <Text
              style={[
                styles.recordBtnText,
                (disabled || limitReached) && styles.recordBtnTextDisabled,
              ]}
            >
              Record what happened
            </Text>
          </TouchableOpacity>

          {recordingCount > 0 && !limitReached ? (
            <Text style={styles.counterText}>
              Recording {activeRecordingNumber} of {MAX_SPEECH_RECORDINGS}
            </Text>
          ) : limitReached ? (
            <Text style={styles.limitReachedText}>
              Maximum {MAX_SPEECH_RECORDINGS} recordings reached. You can edit remarks below.
            </Text>
          ) : null}
        </View>
      )}

      {permState === 'denied' ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>
            Microphone permission was denied. Allow access to record, or type your remarks below instead.
          </Text>
        </View>
      ) : null}

      {errorMsg ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{errorMsg}</Text>
          <Text style={styles.fallbackHint}>You can type your remarks below instead.</Text>
          {retryFileExists && phase === 'idle' && !disabled ? (
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={handleRetry}
              activeOpacity={0.8}
            >
              <Ionicons name="refresh-outline" size={16} color="#1D4ED8" style={{ marginRight: 6 }} />
              <Text style={styles.retryBtnText}>Try again</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    marginTop: 12,
  },
  recordBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EFF6FF',
    borderWidth: 1.5,
    borderColor: '#93C5FD',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  recordBtnDisabled: {
    backgroundColor: '#F1F5F9',
    borderColor: '#CBD5E1',
  },
  recordBtnText: {
    color: '#1D4ED8',
    fontSize: 14,
    fontWeight: '700',
  },
  recordBtnTextDisabled: {
    color: '#94A3B8',
  },
  counterText: {
    fontSize: 12,
    color: '#475569',
    fontWeight: '600',
    marginTop: 6,
  },
  limitReachedText: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '500',
    marginTop: 6,
  },
  recordingBox: {
    backgroundColor: '#FEF2F2',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  recordingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  recordingDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#DC2626',
    marginRight: 8,
  },
  recordingTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    color: '#DC2626',
  },
  timerText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#7F1D1D',
  },
  countdownText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#B91C1C',
    marginBottom: 10,
    textAlign: 'center',
  },
  stopBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#991B1B',
    borderRadius: 10,
    paddingVertical: 10,
  },
  stopBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  translatingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  translatingText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1D4ED8',
  },
  permBox: {
    marginTop: 12,
    backgroundColor: '#FEF2F2',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  permRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  permText: {
    flex: 1,
    fontSize: 13,
    color: '#DC2626',
    fontWeight: '600',
  },
  settingsBtn: {
    marginTop: 10,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#93C5FD',
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 12,
  },
  settingsBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  errorBox: {
    marginTop: 8,
    backgroundColor: '#FEF2F2',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  errorText: {
    fontSize: 13,
    color: '#DC2626',
    fontWeight: '600',
  },
  fallbackHint: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 4,
  },
  retryBtn: {
    marginTop: 8,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#93C5FD',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  retryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1D4ED8',
  },
});
