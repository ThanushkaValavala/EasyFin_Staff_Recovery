import { NativeModules, PermissionsAndroid, Platform } from 'react-native';

const { DownloadNotificationModule } = NativeModules;

export async function ensureAndroidNotificationPermission() {
  if (Platform.OS !== 'android') {
    return false;
  }

  try {
    const sdkVersion = Number(Platform.Version);
    const postNotificationsPerm = PermissionsAndroid.PERMISSIONS?.POST_NOTIFICATIONS;

    if (sdkVersion >= 33 && postNotificationsPerm) {
      const alreadyGranted = await PermissionsAndroid.check(postNotificationsPerm);
      if (!alreadyGranted) {
        const result = await PermissionsAndroid.request(postNotificationsPerm);
        if (result !== PermissionsAndroid.RESULTS.GRANTED) {
          return false;
        }
      }
    }

    if (DownloadNotificationModule?.areNotificationsEnabled) {
      const enabled = await DownloadNotificationModule.areNotificationsEnabled();
      return Boolean(enabled);
    }

    return false;
  } catch (_) {
    return false;
  }
}

export async function notifyAdminDownloadComplete({ uri, filename, mimeType }) {
  if (Platform.OS !== 'android' || !uri || !filename || !mimeType) {
    return { notified: false, permissionDenied: false };
  }

  if (String(uri).startsWith('file://')) {
    return { notified: false, permissionDenied: false };
  }

  const permitted = await ensureAndroidNotificationPermission();
  if (!permitted || !DownloadNotificationModule?.showDownloadCompleteNotification) {
    return { notified: false, permissionDenied: true };
  }

  try {
    const title = 'Download Complete';
    const message = `${filename} downloaded successfully.`;
    const res = await DownloadNotificationModule.showDownloadCompleteNotification(
      uri,
      filename,
      mimeType,
      title,
      message
    );
    const shown = Boolean(res?.shown);
    return { notified: shown, permissionDenied: !shown };
  } catch (err) {
    console.warn('[downloadNotifications] Failed to post notification:', err);
    return { notified: false, permissionDenied: true };
  }
}

export async function openDownloadedExportFile({ uri, mimeType }) {
  if (!uri || !mimeType) {
    throw new Error('Downloaded file reference is missing.');
  }

  if (Platform.OS !== 'android') {
    throw new Error('Opening downloaded files directly is supported on Android.');
  }

  if (!DownloadNotificationModule?.openDownloadedFile) {
    throw new Error('Native file viewer launcher is not available in this build.');
  }

  await DownloadNotificationModule.openDownloadedFile(uri, mimeType);
}
