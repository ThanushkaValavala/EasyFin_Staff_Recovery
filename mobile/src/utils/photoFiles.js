import { File, Directory, Paths } from 'expo-file-system';
import { toFileUri } from '../api';

const SPEEDOMETER_DIR_NAME = 'speedometer';
let _uniqueCounter = 0;

function getSpeedometerDir() {
  return new Directory(Paths.document, SPEEDOMETER_DIR_NAME);
}

function normalizeUriPath(uri) {
  const resolved = toFileUri(uri);
  if (!resolved) return null;
  const noQuery = resolved.split(/[?#]/)[0].replace(/\\/g, '/');
  const match = noQuery.match(/^file:\/\/(.*)$/i);
  if (!match) return null;

  const segments = match[1].split('/');
  const resolvedSegments = [];
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    let decoded = seg;
    try {
      decoded = decodeURIComponent(seg);
    } catch (_) {}
    if (decoded === '..' || seg === '..') {
      resolvedSegments.pop();
    } else {
      resolvedSegments.push(seg);
    }
  }
  return '/' + resolvedSegments.join('/');
}

function getExtension(uri) {
  const clean = String(uri || '').split(/[?#]/)[0];
  const match = clean.match(/(\.[a-zA-Z0-9]{1,8})$/);
  return match ? match[1].toLowerCase() : '.jpg';
}

/**
 * Returns true if uri points to a file inside <documentDirectory>/speedometer/.
 * Never throws.
 */
export function isInSpeedometerDir(uri) {
  try {
    const dir = getSpeedometerDir();
    const dirPath = normalizeUriPath(dir && dir.uri);
    const filePath = normalizeUriPath(uri);
    if (!dirPath || !filePath) return false;
    return filePath.startsWith(dirPath + '/') && filePath.length > dirPath.length + 1;
  } catch (_) {
    return false;
  }
}

/**
 * Copies a photo to <documentDirectory>/speedometer/ with a unique filename.
 * Returns the new file:// URI, or falls back to the original uri on any failure.
 * Never throws.
 */
export async function persistPhoto(uri) {
  if (!uri || typeof uri !== 'string' || !uri.trim()) return uri;
  const resolved = toFileUri(uri);
  if (!resolved) return uri;

  try {
    const dir = getSpeedometerDir();
    if (!dir.exists) {
      dir.create({ intermediates: true, idempotent: true });
    }

    const srcFile = new File(resolved);
    if (srcFile.exists === false) {
      return uri;
    }

    _uniqueCounter = (_uniqueCounter + 1) % 1000000;
    const ext = getExtension(resolved);
    const uniqueName = `speedometer_${Date.now()}_${_uniqueCounter}_${Math.random().toString(36).slice(2, 8)}${ext}`;
    const destFile = new File(dir, uniqueName);

    await srcFile.copy(destFile);
    if (destFile.exists === false) {
      return uri;
    }
    return toFileUri(destFile.uri) || destFile.uri || uri;
  } catch (_) {
    return uri;
  }
}

/**
 * Returns true if the file at uri exists, false otherwise. Never throws.
 */
export function fileExists(uri) {
  try {
    const resolved = toFileUri(uri);
    if (!resolved) return false;
    const file = new File(resolved);
    return Boolean(file.exists);
  } catch (_) {
    return false;
  }
}

/**
 * Deletes a photo ONLY if it resides inside <documentDirectory>/speedometer/.
 * Ignores any other path and never throws.
 */
export function removePhoto(uri) {
  try {
    if (!isInSpeedometerDir(uri)) return false;
    const resolved = toFileUri(uri);
    if (!resolved) return false;
    const file = new File(resolved);
    if (file.exists) {
      file.delete();
      return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}
