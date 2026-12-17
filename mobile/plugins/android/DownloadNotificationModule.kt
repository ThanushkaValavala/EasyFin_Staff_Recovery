package com.easyfin.staffrecovery

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.util.concurrent.atomic.AtomicInteger

class DownloadNotificationModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    private const val CHANNEL_ID = "easyfin_downloads"
    private const val CHANNEL_NAME = "Downloads"
    private const val CHANNEL_DESCRIPTION = "Notifications for completed PDF and Excel exports"
    private val notificationIdCounter = AtomicInteger(2000)
  }

  override fun getName(): String = "DownloadNotificationModule"

  private fun hasNotificationPermission(): Boolean {
    val context = reactApplicationContext
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val granted = ContextCompat.checkSelfPermission(
        context,
        Manifest.permission.POST_NOTIFICATIONS
      ) == PackageManager.PERMISSION_GRANTED
      if (!granted) {
        return false
      }
    }
    return NotificationManagerCompat.from(context).areNotificationsEnabled()
  }

  private fun ensureNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val manager = reactApplicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        ?: return
      if (manager.getNotificationChannel(CHANNEL_ID) == null) {
        val channel = NotificationChannel(
          CHANNEL_ID,
          CHANNEL_NAME,
          NotificationManager.IMPORTANCE_HIGH
        ).apply {
          description = CHANNEL_DESCRIPTION
        }
        manager.createNotificationChannel(channel)
      }
    }
  }

  private fun buildViewIntent(fileUri: String, mimeType: String): Intent {
    val parsedUri = Uri.parse(fileUri)
    return Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(parsedUri, mimeType)
      addFlags(
        Intent.FLAG_GRANT_READ_URI_PERMISSION or
          Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_CLEAR_TOP
      )
    }
  }

  @ReactMethod
  fun areNotificationsEnabled(promise: Promise) {
    try {
      promise.resolve(hasNotificationPermission())
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun showDownloadCompleteNotification(
    fileUri: String,
    filename: String,
    mimeType: String,
    title: String,
    message: String,
    promise: Promise
  ) {
    try {
      if (fileUri.isBlank() || fileUri.startsWith("file://")) {
        promise.reject("INVALID_URI", "A valid Android content URI is required to open the file.")
        return
      }

      if (!hasNotificationPermission()) {
        val result = Arguments.createMap().apply {
          putBoolean("shown", false)
          putString("reason", "permission_denied")
        }
        promise.resolve(result)
        return
      }

      ensureNotificationChannel()

      val notificationId = notificationIdCounter.incrementAndGet()
      val viewIntent = buildViewIntent(fileUri, mimeType)
      val pendingIntentFlags =
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      val pendingIntent = PendingIntent.getActivity(
        reactApplicationContext,
        notificationId,
        viewIntent,
        pendingIntentFlags
      )

      val builder = NotificationCompat.Builder(reactApplicationContext, CHANNEL_ID)
        .setSmallIcon(android.R.drawable.stat_sys_download_done)
        .setContentTitle(title.ifBlank { "Download Complete" })
        .setContentText(message.ifBlank { "$filename downloaded successfully." })
        .setStyle(
          NotificationCompat.BigTextStyle()
            .bigText(message.ifBlank { "$filename downloaded successfully." })
        )
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setCategory(NotificationCompat.CATEGORY_STATUS)
        .setAutoCancel(true)
        .setContentIntent(pendingIntent)

      NotificationManagerCompat.from(reactApplicationContext).notify(notificationId, builder.build())

      val result = Arguments.createMap().apply {
        putBoolean("shown", true)
        putInt("notificationId", notificationId)
      }
      promise.resolve(result)
    } catch (e: SecurityException) {
      val result = Arguments.createMap().apply {
        putBoolean("shown", false)
        putString("reason", "permission_denied")
      }
      promise.resolve(result)
    } catch (e: Exception) {
      promise.reject("NOTIFICATION_FAILED", e.message ?: "Failed to show download notification.", e)
    }
  }

  @ReactMethod
  fun openDownloadedFile(fileUri: String, mimeType: String, promise: Promise) {
    try {
      if (fileUri.isBlank() || fileUri.startsWith("file://")) {
        promise.reject("INVALID_URI", "A valid Android content URI is required to open the file.")
        return
      }

      val viewIntent = buildViewIntent(fileUri, mimeType)
      reactApplicationContext.startActivity(viewIntent)
      promise.resolve(true)
    } catch (e: ActivityNotFoundException) {
      promise.reject(
        "NO_APP_FOUND",
        "No compatible application was found on this device to open this file.",
        e
      )
    } catch (e: Exception) {
      promise.reject("OPEN_FAILED", e.message ?: "Could not open the downloaded file.", e)
    }
  }
}
