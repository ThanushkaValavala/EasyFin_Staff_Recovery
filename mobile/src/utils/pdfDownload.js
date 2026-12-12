import { File, Paths } from 'expo-file-system';
import { downloadAsync } from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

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
