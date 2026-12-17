import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { StorageAccessFramework, downloadAsync } from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import * as Sharing from 'expo-sharing';
import { notifyAdminDownloadComplete } from './downloadNotifications';

const DOWNLOADS_DIR_URI_KEY = 'easyfin_android_downloads_dir_uri';

function sanitizeIdPart(value, fallback = 'form') {
  const cleaned = String(value || '').replace(/[^A-Za-z0-9_-]/g, '');
  return cleaned || fallback;
}

function getHeaderCaseInsensitive(headers, name) {
  if (!headers || typeof headers !== 'object') return null;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (String(k).toLowerCase() === target && typeof v === 'string' && v.trim()) {
      return v.trim();
    }
  }
  return null;
}

function extractSessionIdFromHeaders(headers) {
  const fromHeader = getHeaderCaseInsensitive(headers, 'X-Session-Id');
  if (fromHeader) return fromHeader;

  const disposition = getHeaderCaseInsensitive(headers, 'Content-Disposition');
  if (disposition) {
    const match = disposition.match(/EasyFin_Recovery_Form_([A-Za-z0-9_-]+)\.pdf/i);
    if (match && match[1]) return match[1];
  }
  return null;
}

function deleteTempFileQuietly(file) {
  try {
    if (file && file.exists) {
      file.delete();
    }
  } catch (_) {}
}

/**
 * Download a recovery form PDF to a unique temporary cache file, verify HTTP 200
 * and %PDF magic bytes, and open it with Sharing.shareAsync.
 * Deletes only the temporary file created by this attempt on failure.
 */
export async function downloadAndShareRecoveryPdf({
  url,
  sessionId,
  headers,
  onAuthError,
}) {
  const sharingAvailable = await Sharing.isAvailableAsync();
  if (!sharingAvailable) {
    throw new Error('Sharing is not available on this device.');
  }

  const ts = Date.now();
  const initialId = sanitizeIdPart(sessionId, 'form');
  let tempFile = new File(Paths.cache, `EasyFin_Recovery_Form_${initialId}_${ts}.pdf`);
  let renamedFile = null;

  try {
    const result = await downloadAsync(url, tempFile.uri, headers ? { headers } : {});

    if (onAuthError && (result.status === 401 || result.status === 403)) {
      deleteTempFileQuietly(tempFile);
      await onAuthError(result.status);
      return { authHandled: true };
    }

    if (result.status !== 200) {
      throw new Error(`Server returned ${result.status}`);
    }

    const bytes = await tempFile.bytes();
    const isPdf =
      bytes &&
      bytes.length >= 4 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46;

    if (!isPdf) {
      throw new Error('The file was not a valid PDF');
    }

    const resolvedSessionId = extractSessionIdFromHeaders(result.headers);
    if (resolvedSessionId) {
      const safeResolvedId = sanitizeIdPart(resolvedSessionId, initialId);
      if (safeResolvedId !== initialId) {
        const target = new File(Paths.cache, `EasyFin_Recovery_Form_${safeResolvedId}_${ts}.pdf`);
        tempFile.move(target);
        renamedFile = target;
      }
    }

    const fileToShare = renamedFile || tempFile;
    try {
      await Sharing.shareAsync(fileToShare.uri, {
        mimeType: 'application/pdf',
        dialogTitle: 'EasyFin Recovery Form',
        UTI: 'com.adobe.pdf',
      });
    } catch (shareErr) {
      console.warn('[pdfDownload] Sharing.shareAsync failed:', shareErr);
      throw new Error('Could not open the file');
    }

    return { authHandled: false, uri: fileToShare.uri };
  } catch (err) {
    console.warn('[pdfDownload] PDF download/share failed:', err);
    deleteTempFileQuietly(renamedFile);
    deleteTempFileQuietly(tempFile);
    throw err;
  }
}

function extractFilenameFromHeaders(headers) {
  const disposition = getHeaderCaseInsensitive(headers, 'Content-Disposition');
  if (!disposition) return null;
  const match = disposition.match(/filename="?([^";]+)"?/i);
  if (match && match[1]) {
    const cleaned = match[1].replace(/[^A-Za-z0-9._-]/g, '');
    return cleaned || null;
  }
  return null;
}

function hasPdfSignature(bytes) {
  return (
    Boolean(bytes) &&
    bytes.length >= 4 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46
  );
}

function hasValidZipSignature(bytes) {
  if (!bytes || bytes.length < 22) return false;
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    return false;
  }
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i -= 1) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      return true;
    }
  }
  return false;
}

function validateDownloadedBytes(bytes, magicType, expectedLength) {
  if (!bytes || bytes.length === 0) {
    throw new Error('Downloaded file was empty.');
  }
  if (Number.isFinite(expectedLength) && expectedLength > 0 && bytes.length !== expectedLength) {
    throw new Error('Downloaded file size did not match server response.');
  }
  if (magicType === 'pdf' && !hasPdfSignature(bytes)) {
    throw new Error('The downloaded file was not a valid PDF.');
  }
  if (magicType === 'xlsx' && !hasValidZipSignature(bytes)) {
    throw new Error('The downloaded file was not a valid Excel workbook.');
  }
}

function writeBinaryToSafDirectory(dirUri, filename, mimeType, bytes, magicType) {
  const dir = new Directory(dirUri);
  const targetFile = dir.createFile(filename, mimeType);
  targetFile.write(bytes);
  return targetFile.bytes().then((writtenBytes) => {
    validateDownloadedBytes(writtenBytes, magicType, bytes.length);
    return targetFile.uri;
  });
}

/**
 * Download an admin export (PDF or XLSX) using Bearer authentication,
 * verify its binary integrity, and save it directly to the device Downloads folder
 * without opening the system share sheet.
 */
export async function downloadAndSaveAdminExport({
  url,
  defaultFilename,
  magicType = 'pdf',
  mimeType = 'application/pdf',
  headers,
  onAuthError,
}) {
  const ts = Date.now();
  const safeDefault = String(defaultFilename || 'export').replace(/[^A-Za-z0-9._-]/g, '') || 'export';
  const tempFile = new File(Paths.cache, `tmp_${ts}_${safeDefault}`);

  try {
    const result = await downloadAsync(url, tempFile.uri, headers ? { headers } : {});

    if (onAuthError && (result.status === 401 || result.status === 403)) {
      await onAuthError(result.status);
      return { authHandled: true };
    }

    if (result.status !== 200) {
      let errMsg = `Server returned ${result.status}`;
      try {
        const bodyText = await tempFile.text();
        const parsed = JSON.parse(bodyText);
        if (parsed && typeof parsed.message === 'string' && parsed.message.trim()) {
          errMsg = parsed.message.trim();
        }
      } catch (_) {}
      throw new Error(errMsg);
    }

    const bytes = await tempFile.bytes();
    const contentLengthHeader = getHeaderCaseInsensitive(result.headers, 'Content-Length');
    const expectedLength = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : NaN;
    validateDownloadedBytes(bytes, magicType, expectedLength);

    const headerFilename = extractFilenameFromHeaders(result.headers);
    const resolvedFilename = headerFilename || safeDefault;

    if (Platform.OS === 'android') {
      const savedDirUri = await SecureStore.getItemAsync(DOWNLOADS_DIR_URI_KEY).catch(() => null);
      if (savedDirUri) {
        try {
          const savedUri = await writeBinaryToSafDirectory(
            savedDirUri,
            resolvedFilename,
            mimeType,
            bytes,
            magicType
          );
          const notifResult = await notifyAdminDownloadComplete({
            uri: savedUri,
            filename: resolvedFilename,
            mimeType,
          });
          return {
            authHandled: false,
            uri: savedUri,
            filename: resolvedFilename,
            mimeType,
            notificationShown: notifResult.notified,
            notificationDenied: notifResult.permissionDenied,
          };
        } catch (_) {
          await SecureStore.deleteItemAsync(DOWNLOADS_DIR_URI_KEY).catch(() => {});
        }
      }

      const initialUri = StorageAccessFramework.getUriForDirectoryInRoot('Download');
      let pickedDir;
      try {
        pickedDir = await Directory.pickDirectoryAsync(initialUri);
      } catch (_) {
        throw new Error('Download cancelled. Please select your Downloads folder to save the file.');
      }

      if (!pickedDir?.uri) {
        throw new Error('No Downloads folder was selected.');
      }

      const savedUri = await writeBinaryToSafDirectory(
        pickedDir.uri,
        resolvedFilename,
        mimeType,
        bytes,
        magicType
      );
      await SecureStore.setItemAsync(DOWNLOADS_DIR_URI_KEY, pickedDir.uri).catch(() => {});

      const notifResult = await notifyAdminDownloadComplete({
        uri: savedUri,
        filename: resolvedFilename,
        mimeType,
      });

      return {
        authHandled: false,
        uri: savedUri,
        filename: resolvedFilename,
        mimeType,
        notificationShown: notifResult.notified,
        notificationDenied: notifResult.permissionDenied,
      };
    }

    const localTarget = new File(Paths.document, resolvedFilename);
    deleteTempFileQuietly(localTarget);
    tempFile.move(localTarget);
    return { authHandled: false, uri: localTarget.uri, filename: resolvedFilename };
  } finally {
    deleteTempFileQuietly(tempFile);
  }
}
