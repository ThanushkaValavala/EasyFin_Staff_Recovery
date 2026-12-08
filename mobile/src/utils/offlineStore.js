/**
 * Durable offline storage for recovery sessions.
 * Pending sessions are stored in SecureStore and synchronized to the backend
 * when connectivity is restored.
 *
 * For Bike/Car sessions, both starting and ending speedometer photo URIs are preserved
 * locally and uploaded during sync before the session is removed from the pending queue.
 */
import * as SecureStore from 'expo-secure-store';
import * as Location from 'expo-location';
import { File, Directory, Paths } from 'expo-file-system';
import { downloadAsync } from 'expo-file-system/legacy';
import { apiGet, apiPost, apiUploadFile, apiUploadFiles, toFileUri } from '../api';
import { persistPhoto, removePhoto, isInSpeedometerDir } from './photoFiles';

const MAX_AUDIO_CACHE_BYTES = 50 * 1024 * 1024; // 50 MB

/**
 * Prune audio cache in <cacheDirectory>voice/ to keep it under 50 MB
 * by deleting the oldest files first.
 */
export async function pruneAudioCache() {
  try {
    const voiceDir = new Directory(Paths.cache, 'voice');
    if (!voiceDir.exists) return;
    const items = typeof voiceDir.list === 'function' ? voiceDir.list() : [];
    const files = [];
    let totalBytes = 0;
    for (const item of items) {
      try {
        if (item && item.exists) {
          const size = typeof item.size === 'number' ? item.size : 0;
          const time = item.lastModified || item.modificationTime || item.creationTime || 0;
          files.push({ file: item, size, time });
          totalBytes += size;
        }
      } catch (_) {}
    }
    if (totalBytes > MAX_AUDIO_CACHE_BYTES) {
      // Sort ascending by time (oldest first)
      files.sort((a, b) => a.time - b.time);
      for (const entry of files) {
        if (totalBytes <= MAX_AUDIO_CACHE_BYTES) break;
        try {
          entry.file.delete();
          totalBytes -= entry.size;
        } catch (_) {}
      }
    }
  } catch (e) {
    console.warn('[offlineStore] pruneAudioCache error:', e.message);
  }
}

/**
 * Copies a local recording to <cacheDirectory>voice/<sessionId>.m4a after successful upload.
 * Prunes cache to keep total under 50 MB.
 */
export async function copyRecordingToCache(sessionId, localUri) {
  if (!sessionId || !localUri) return null;
  const normalized = toFileUri(localUri);
  if (!normalized) return null;
  try {
    const voiceDir = new Directory(Paths.cache, 'voice');
    if (!voiceDir.exists) {
      try {
        voiceDir.create({ intermediates: true });
      } catch (_) {}
    }
    const targetFile = new File(voiceDir, `${sessionId}.m4a`);
    const srcFile = new File(normalized);
    if (srcFile.exists) {
      if (targetFile.exists) {
        try {
          targetFile.delete();
        } catch (_) {}
      }
      await srcFile.copy(targetFile);
      await pruneAudioCache();
      return toFileUri(targetFile.uri);
    }
  } catch (e) {
    console.warn('[offlineStore] copyRecordingToCache error:', e.message);
  }
  return null;
}

/**
 * Returns the cached local audio path for a session:
 * if <cacheDirectory>voice/<sessionId>.m4a exists, return it;
 * otherwise fetch the signed URL from /recovery/sessions/:id/voice-url,
 * download to that path, and return it.
 */
export async function getCachedAudio(sessionId, signedUrlFetcher) {
  if (!sessionId) return null;
  try {
    const voiceDir = new Directory(Paths.cache, 'voice');
    if (!voiceDir.exists) {
      try {
        voiceDir.create({ intermediates: true });
      } catch (_) {}
    }

    const targetFile = new File(voiceDir, `${sessionId}.m4a`);
    if (targetFile.exists) {
      return toFileUri(targetFile.uri);
    }

    let signedUrl = null;
    if (typeof signedUrlFetcher === 'function') {
      const res = await signedUrlFetcher(sessionId);
      signedUrl = typeof res === 'string' ? res : (res?.url || res?.signedUrl || res?.voiceUrl);
    } else {
      const res = await apiGet(`/recovery/sessions/${sessionId}/voice-url`);
      signedUrl = res?.url || res?.signedUrl || res?.voiceUrl;
    }

    if (!signedUrl) {
      return null;
    }

    await downloadAsync(signedUrl, targetFile.uri);
    await pruneAudioCache();

    return toFileUri(targetFile.uri);
  } catch (e) {
    console.warn('[offlineStore] getCachedAudio error:', e.message);
    return null;
  }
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
  } catch (e) {}
  return '';
}

const PENDING_KEY = 'pending_recovery_sessions';
const HISTORY_CACHE_KEY = 'cached_recovery_history';

let _syncInProgress = false;

// ── Read / write pending list ────────────────────────────────────────────────

async function readPending() {
  try {
    const raw = await SecureStore.getItemAsync(PENDING_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    console.warn('[offlineStore] readPending error:', e.message);
    return [];
  }
}

async function writePending(list) {
  const json = JSON.stringify(list);
  await SecureStore.setItemAsync(PENDING_KEY, json);
  // Verify write succeeded
  const check = await SecureStore.getItemAsync(PENDING_KEY);
  if (!check && list.length > 0) {
    throw new Error('Failed to verify pending session storage write');
  }
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Save a completed session locally (pending sync).
 * Preserves all metadata, GPS points, and photo URIs.
 */
export async function savePendingSession(session) {
  if (!session || !session.deviceSessionId) {
    throw new Error('deviceSessionId is required to save pending recovery');
  }

  const list = await readPending();
  const exists = list.some((s) => s.deviceSessionId === session.deviceSessionId);
  if (!exists) {
    const nextSession = { ...session, _syncStatus: 'PENDING' };
    if (nextSession.startPhotoUri && !isInSpeedometerDir(nextSession.startPhotoUri)) {
      nextSession.startPhotoUri = await persistPhoto(nextSession.startPhotoUri);
    }
    if (nextSession.endPhotoUri && !isInSpeedometerDir(nextSession.endPhotoUri)) {
      nextSession.endPhotoUri = await persistPhoto(nextSession.endPhotoUri);
    }
    if (nextSession.proofPhotoUri && !isInSpeedometerDir(nextSession.proofPhotoUri)) {
      nextSession.proofPhotoUri = await persistPhoto(nextSession.proofPhotoUri);
    }
    list.push(nextSession);
    await writePending(list);
    console.log(
      '[offlineStore] Saved pending session:',
      nextSession.deviceSessionId,
      'mode:', nextSession.transportMode || nextSession.vehicleType,
      'startPhoto:', nextSession.startPhotoUri ? 'present' : 'none',
      'endPhoto:', nextSession.endPhotoUri ? 'present' : 'none',
      'proofPhoto:', nextSession.proofPhotoUri ? 'present' : 'none',
      'routePhoto:', nextSession.routePhotoUri ? 'present' : 'none',
      'voice:', nextSession.voiceUri ? 'present' : 'none',
      'customerMet:', nextSession.customerMet,
      'points:', (nextSession.points || []).length
    );
  }
}

/**
 * Return all locally stored pending sessions.
 */
export async function getPendingSessions() {
  return readPending();
}

/**
 * Attempt to sync all pending sessions to the backend.
 *
 * Prevents multiple simultaneous sync runs.
 *
 * For WALK / OTHER:
 *   - If a voice note is present, uploads via POST /recovery/sync (multipart).
 *   - Otherwise synchronizes metadata and GPS points via POST /recovery/sync (JSON).
 *
 * For BIKE / CAR:
 *   - If started online (has real backend sessionId), uploads ending photo via
 *     POST /recovery/sessions/:sessionId/finish and GPS points via points endpoint.
 *     Voice note (if present) is included in the same multipart upload.
 *   - If started offline (full offline session), uploads BOTH startPhoto and endPhoto
 *     plus all metadata and GPS points via POST /recovery/sync (multipart).
 *     Voice note (if present) is included in the same multipart upload.
 *   - Retains session in queue if either required photo is missing.
 *
 * Each session is removed from the local queue ONLY after verified server success.
 * The local voice file is never deleted until the server confirms the upload.
 * Returns { synced, failed, inProgress }.
 */
export async function syncPendingSessions() {
  if (_syncInProgress) {
    console.log('[offlineStore] Sync already in progress, skipping concurrent trigger');
    return { synced: 0, failed: 0, inProgress: true };
  }

  _syncInProgress = true;
  try {
    const list = await readPending();
    if (!list.length) return { synced: 0, failed: 0 };

    let synced = 0;
    let failed = 0;
    const remaining = [];

    for (const session of list) {
      try {
        let startAddress = session.startAddress || '';
        let endAddress = session.endAddress || '';
        if (!startAddress && session.startLocation) {
          try {
            startAddress = await getReadableAddress(session.startLocation);
          } catch (e) {}
        }
        if (!endAddress && session.endLocation) {
          try {
            endAddress = await getReadableAddress(session.endLocation);
          } catch (e) {}
        }
        startAddress = startAddress || '';
        endAddress = endAddress || '';

        const mode = String(session.transportMode || session.vehicleType || 'WALK').toUpperCase();
        const isWalkLike = mode === 'WALK' || mode === 'OTHER';
        const needsPhotos = mode === 'BIKE' || mode === 'CAR';

        // Check if session was started online (real backend sessionId)
        const hasBackendSession = session.sessionId &&
          String(session.sessionId).startsWith('SESS-') &&
          session.sessionId !== session.deviceSessionId &&
          !String(session.sessionId).startsWith('SESS-SYNC-');

        if (session.proofPhotoUri) {
          const endLoc = session.endLocation || {};
          const proofMeta = {
            distanceMeters: String(Math.round(session.distanceMeters || 0)),
            durationSeconds: String(Math.round(session.durationSeconds || 0)),
            movingSeconds: session.movingSeconds != null ? String(Math.round(session.movingSeconds)) : '',
            idleSeconds: session.idleSeconds != null ? String(Math.round(session.idleSeconds)) : '',
            unknownSeconds: session.unknownSeconds != null ? String(Math.round(session.unknownSeconds)) : '',
            startAddress,
            endAddress,
            endLocation: JSON.stringify({
              latitude: endLoc.latitude || 0,
              longitude: endLoc.longitude || 0,
              accuracy: endLoc.accuracy || 0,
            }),
            remarks: session.remarks || session.rawRemarks || '',
            visitRemarks: session.visitRemarks || '',
            nlpDetails: session.nlpDetails || '',
            voiceDurationSeconds: session.voiceUri ? String(session.voiceDurationSeconds || 0) : '',
          };
          if (session.customerMet === true) {
            proofMeta.customerMet = 'true';
            proofMeta.customerNames = JSON.stringify(Array.isArray(session.customerNames) ? session.customerNames : []);
            if (session.metAt) proofMeta.metAt = session.metAt;
            if (session.recoveryForm) {
              proofMeta.recoveryForm = JSON.stringify(session.recoveryForm);
            }
          } else if (session.customerMet === false) {
            proofMeta.customerMet = 'false';
            const nmr = session.notMetReason || session.visitRemarks || '';
            if (nmr) proofMeta.notMetReason = nmr;
            if (session.nextFollowUpDate) proofMeta.nextFollowUpDate = session.nextFollowUpDate;
          }

          if (hasBackendSession) {
            const filesMap = {
              proofPhoto: toFileUri(session.proofPhotoUri),
              ...(session.endPhotoUri ? { endPhoto: toFileUri(session.endPhotoUri) } : {}),
              ...(session.voiceUri ? { voice: toFileUri(session.voiceUri) } : {}),
            };
            await apiUploadFiles(
              `/recovery/sessions/${session.sessionId}/finish`,
              proofMeta,
              filesMap
            );
            if (session.voiceUri) {
              try {
                await copyRecordingToCache(session.sessionId, session.voiceUri);
              } catch (_) {}
            }
            if (Array.isArray(session.points) && session.points.length > 0) {
              await apiPost(`/recovery/sessions/${session.sessionId}/points`, {
                points: session.points,
                incrementalDistanceMeters: 0,
              }).catch(() => {});
            }
          } else {
            const offlineProofMeta = {
              ...proofMeta,
              deviceSessionId: session.deviceSessionId,
              sessionId: session.sessionId,
              vehicleType: mode,
              vehicleNumber: session.vehicleNumber || '',
              startTime: session.startTime,
              endTime: session.endTime,
              startLocation: JSON.stringify(session.startLocation || null),
              endLocation: JSON.stringify(session.endLocation || null),
              points: JSON.stringify(session.points || []),
              ...(session.plannedLocation ? { plannedLocation: JSON.stringify(session.plannedLocation) } : {}),
              ...(session.plannedPersonCount != null ? { plannedPersonCount: String(session.plannedPersonCount) } : {}),
              ...(Array.isArray(session.plannedNames) ? { plannedNames: JSON.stringify(session.plannedNames) } : {}),
            };
            const filesMap = {
              proofPhoto: toFileUri(session.proofPhotoUri),
              ...(session.startPhotoUri ? { startPhoto: toFileUri(session.startPhotoUri) } : {}),
              ...(session.endPhotoUri ? { endPhoto: toFileUri(session.endPhotoUri) } : {}),
              ...(session.voiceUri ? { voice: toFileUri(session.voiceUri) } : {}),
            };
            await apiUploadFiles('/recovery/sync', offlineProofMeta, filesMap);
            if (session.voiceUri) {
              try {
                await copyRecordingToCache(session.sessionId || session.deviceSessionId, session.voiceUri);
              } catch (_) {}
            }
          }

          if (session.routePhotoUri) {
            await apiUploadFile(
              `/recovery/sessions/${session.sessionId}/evidence`,
              { kind: 'ROUTE' },
              'photo',
              session.routePhotoUri
            ).catch(() => {});
          }
          removePhoto(session.startPhotoUri);
          removePhoto(session.endPhotoUri);
          removePhoto(session.proofPhotoUri);
          synced++;
          continue;
        }

        if (needsPhotos) {
          // If session was started online: start photo is already on server.
          // Only the end photo (and optional voice) need to be uploaded to finish.
          if (hasBackendSession && session.endPhotoUri) {
            console.log('[offlineStore] Syncing online-started Bike/Car session with end photo:', session.sessionId);
            const endLoc = session.endLocation || {};
            const onlineFinishMeta = (() => {
              const base = {
                distanceMeters: String(Math.round(session.distanceMeters || 0)),
                durationSeconds: String(Math.round(session.durationSeconds || 0)),
                movingSeconds: session.movingSeconds != null ? String(Math.round(session.movingSeconds)) : '',
                idleSeconds: session.idleSeconds != null ? String(Math.round(session.idleSeconds)) : '',
                unknownSeconds: session.unknownSeconds != null ? String(Math.round(session.unknownSeconds)) : '',
                startAddress,
                endAddress,
                endLocation: JSON.stringify({
                  latitude: endLoc.latitude || 0,
                  longitude: endLoc.longitude || 0,
                  accuracy: endLoc.accuracy || 0,
                }),
                remarks: session.remarks || session.rawRemarks || '',
                visitRemarks: session.visitRemarks || '',
                nlpDetails: session.nlpDetails || '',
                voiceDurationSeconds: session.voiceUri ? String(session.voiceDurationSeconds || 0) : '',
              };
              if (session.customerMet === true) {
                base.customerMet = 'true';
                base.customerNames = JSON.stringify(Array.isArray(session.customerNames) ? session.customerNames : []);
                if (session.metAt) base.metAt = session.metAt;
              } else if (session.customerMet === false) {
                base.customerMet = 'false';
                const nmr = session.notMetReason || session.visitRemarks || '';
                if (nmr) base.notMetReason = nmr;
              }
              if (session.recoveryForm) {
                base.recoveryForm = JSON.stringify(session.recoveryForm);
              }
              return base;
            })();

            if (session.voiceUri) {
              // Include voice in the same multipart upload; never delete locally until confirmed
              const onlineFilesMap = {
                endPhoto: toFileUri(session.endPhotoUri),
                voice: toFileUri(session.voiceUri),
              };
              await apiUploadFiles(
                `/recovery/sessions/${session.sessionId}/finish`,
                onlineFinishMeta,
                onlineFilesMap
              );
              try {
                await copyRecordingToCache(session.sessionId, session.voiceUri);
              } catch (_) {}
            } else {
              await apiUploadFile(
                `/recovery/sessions/${session.sessionId}/finish`,
                onlineFinishMeta,
                'endPhoto',
                toFileUri(session.endPhotoUri)
              );
            }

            // Flush points if any were captured locally
            if (Array.isArray(session.points) && session.points.length > 0) {
              await apiPost(`/recovery/sessions/${session.sessionId}/points`, {
                points: session.points,
                incrementalDistanceMeters: 0,
              }).catch(() => {});
            }

            if (session.routePhotoUri) {
              await apiUploadFile(
                `/recovery/sessions/${session.sessionId}/evidence`,
                { kind: 'ROUTE' },
                'photo',
                session.routePhotoUri
              ).catch(() => {});
            }

            console.log('[offlineStore] Confirmed sync for online session:', session.sessionId);
            removePhoto(session.startPhotoUri);
            removePhoto(session.endPhotoUri);
            synced++;
            continue;
          }

          // Fully offline Bike/Car recovery: requires BOTH starting and ending photos
          if (!session.startPhotoUri || !session.endPhotoUri) {
            console.warn(
              '[offlineStore] Cannot sync Bike/Car recovery without both photos:',
              session.deviceSessionId,
              'start:', !!session.startPhotoUri,
              'end:', !!session.endPhotoUri
            );
            failed++;
            remaining.push(session);
            continue;
          }

          console.log('[offlineStore] Syncing full offline Bike/Car recovery with both photos:', session.deviceSessionId);
          const bikeCarSyncMeta = (() => {
            const base = {
              deviceSessionId: session.deviceSessionId,
              sessionId: session.sessionId,
              vehicleType: mode,
              vehicleNumber: session.vehicleNumber || '',
              startTime: session.startTime,
              endTime: session.endTime,
              durationSeconds: String(Math.round(session.durationSeconds || 0)),
              distanceMeters: String(Math.round(session.distanceMeters || 0)),
              movingSeconds: session.movingSeconds != null ? String(Math.round(session.movingSeconds)) : '',
              idleSeconds: session.idleSeconds != null ? String(Math.round(session.idleSeconds)) : '',
              unknownSeconds: session.unknownSeconds != null ? String(Math.round(session.unknownSeconds)) : '',
              startAddress,
              endAddress,
              remarks: session.remarks || session.rawRemarks || '',
              visitRemarks: session.visitRemarks || '',
              nlpDetails: session.nlpDetails || '',
              voiceDurationSeconds: session.voiceUri ? String(session.voiceDurationSeconds || 0) : '',
              startLocation: JSON.stringify(session.startLocation || null),
              endLocation: JSON.stringify(session.endLocation || null),
              points: JSON.stringify(session.points || []),
            };
            if (session.customerMet === true) {
              base.customerMet = 'true';
              base.customerNames = JSON.stringify(Array.isArray(session.customerNames) ? session.customerNames : []);
              if (session.metAt) base.metAt = session.metAt;
            } else if (session.customerMet === false) {
              base.customerMet = 'false';
              const nmr = session.notMetReason || session.visitRemarks || '';
              if (nmr) base.notMetReason = nmr;
            }
            if (session.recoveryForm) {
              base.recoveryForm = JSON.stringify(session.recoveryForm);
            }
            return base;
          })();
          await apiUploadFiles(
            '/recovery/sync',
            bikeCarSyncMeta,
            {
              startPhoto: toFileUri(session.startPhotoUri),
              endPhoto: toFileUri(session.endPhotoUri),
              ...(session.voiceUri ? { voice: toFileUri(session.voiceUri) } : {}),
            }
          );
          if (session.voiceUri) {
            try {
              await copyRecordingToCache(session.sessionId || session.deviceSessionId, session.voiceUri);
            } catch (_) {}
          }

          console.log('[offlineStore] Confirmed sync for full offline Bike/Car session:', session.deviceSessionId);
          if (session.routePhotoUri) {
            await apiUploadFile(
              `/recovery/sessions/${session.sessionId}/evidence`,
              { kind: 'ROUTE' },
              'photo',
              session.routePhotoUri
            ).catch(() => {});
          }
          removePhoto(session.startPhotoUri);
          removePhoto(session.endPhotoUri);
          synced++;
        } else {
          // WALK or OTHER: sync — with voice if present, otherwise plain JSON
          console.log(`[offlineStore] Syncing ${mode} session (no photo required):`, session.deviceSessionId);
          if (session.voiceUri) {
            // Never delete local voice file until server confirms; upload together with metadata
            await apiUploadFiles('/recovery/sync', {
              ...(() => {
                const { voiceUri: _v, startPhotoUri: _sp, endPhotoUri: _ep, recoveryForm: _rf, ...rest } = session;
                return rest;
              })(),
              vehicleType: mode,
              visitRemarks: session.visitRemarks || '',
              movingSeconds: session.movingSeconds != null ? Math.round(session.movingSeconds) : null,
              idleSeconds: session.idleSeconds != null ? Math.round(session.idleSeconds) : null,
              unknownSeconds: session.unknownSeconds != null ? Math.round(session.unknownSeconds) : null,
              startAddress,
              endAddress,
              points: JSON.stringify(session.points || []),
              customerMet: session.customerMet != null ? String(session.customerMet) : '',
              customerNames: JSON.stringify(session.customerNames || []),
              metAt: session.metAt || '',
              notMetReason: session.notMetReason || (session.customerMet === false ? (session.visitRemarks || '') : ''),
              voiceDurationSeconds: String(session.voiceDurationSeconds || 0),
              startLocation: JSON.stringify(session.startLocation || null),
              endLocation: JSON.stringify(session.endLocation || null),
              ...(session.recoveryForm ? { recoveryForm: JSON.stringify(session.recoveryForm) } : {}),
            }, { voice: toFileUri(session.voiceUri) });
            try {
              await copyRecordingToCache(session.sessionId || session.deviceSessionId, session.voiceUri);
            } catch (_) {}
          } else {
            const walkSyncPayload = {
              ...session,
              vehicleType: mode,
              visitRemarks: session.visitRemarks || '',
              movingSeconds: session.movingSeconds != null ? Math.round(session.movingSeconds) : null,
              idleSeconds: session.idleSeconds != null ? Math.round(session.idleSeconds) : null,
              unknownSeconds: session.unknownSeconds != null ? Math.round(session.unknownSeconds) : null,
              startAddress,
              endAddress,
              points: session.points || [],
            };
            // Always forward customer-met fields if present (undefined fields are ignored by JSON.stringify)
            if (session.customerMet === true) {
              walkSyncPayload.customerMet = true;
              walkSyncPayload.customerNames = Array.isArray(session.customerNames) ? session.customerNames : [];
              if (session.metAt) walkSyncPayload.metAt = session.metAt;
            } else if (session.customerMet === false) {
              walkSyncPayload.customerMet = false;
              const nmr = session.notMetReason || session.visitRemarks;
              if (nmr) walkSyncPayload.notMetReason = nmr;
            }
            if (session.recoveryForm) {
              walkSyncPayload.recoveryForm = session.recoveryForm;
            }
            await apiPost('/recovery/sync', walkSyncPayload);
          }

          console.log(`[offlineStore] Confirmed sync for ${mode} session:`, session.deviceSessionId);
          if (session.routePhotoUri) {
            await apiUploadFile(
              `/recovery/sessions/${session.sessionId}/evidence`,
              { kind: 'ROUTE' },
              'photo',
              session.routePhotoUri
            ).catch(() => {});
          }
          removePhoto(session.startPhotoUri);
          removePhoto(session.endPhotoUri);
          synced++;
        }
      } catch (err) {
        console.warn('[offlineStore] sync failed for', session.deviceSessionId, '—', err.message);
        failed++;
        remaining.push(session);
      }
    }

    await writePending(remaining);
    return { synced, failed };
  } finally {
    _syncInProgress = false;
  }
}

// ── History cache (fallback when backend is unreachable) ─────────────────────

export async function cacheHistory(sessions) {
  try {
    await SecureStore.setItemAsync(HISTORY_CACHE_KEY, JSON.stringify(sessions));
  } catch (e) {
    console.warn('[offlineStore] cacheHistory error:', e.message);
  }
}

export async function getCachedHistory() {
  try {
    const raw = await SecureStore.getItemAsync(HISTORY_CACHE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    console.warn('[offlineStore] getCachedHistory error:', e.message);
    return [];
  }
}
