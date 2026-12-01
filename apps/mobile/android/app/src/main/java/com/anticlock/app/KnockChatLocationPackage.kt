package com.anticlock.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.ServiceCompat
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.common.LifecycleState
import com.facebook.react.uimanager.ViewManager
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class KnockChatLocationPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(KnockChatLocationModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}

class KnockChatLocationModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "KnockChatLocation"

  @ReactMethod
  fun start(id: String, endpoint: String, writer: String, expiresAt: Double, promise: Promise) {
    if (context.lifecycleState != LifecycleState.RESUMED || !context.hasLocationPermission()) {
      promise.reject("location_unavailable", "Open Knock and allow location access before sharing.")
      return
    }
    try {
      KnockLiveLocationService.requestedId = id
      val service = Intent(context, KnockLiveLocationService::class.java)
        .putExtra("id", id)
        .putExtra("endpoint", endpoint)
        .putExtra("writer", writer)
        .putExtra("expiresAt", expiresAt.toLong())
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(service)
      else context.startService(service)
      promise.resolve(null)
    } catch (_: RuntimeException) {
      if (KnockLiveLocationService.requestedId == id) KnockLiveLocationService.requestedId = null
      promise.reject("location_unavailable", "Could not start live location. Open Knock and try again.")
    }
  }

  @ReactMethod
  fun stop(id: String, promise: Promise) {
    if (KnockLiveLocationService.requestedId == id || KnockLiveLocationService.activeId == id) {
      KnockLiveLocationService.requestedId = null
      context.stopService(Intent(context, KnockLiveLocationService::class.java))
    }
    promise.resolve(null)
  }

  @ReactMethod
  fun isActive(id: String, promise: Promise) {
    promise.resolve(KnockLiveLocationService.activeId == id)
  }

  override fun invalidate() {
    KnockLiveLocationService.requestedId = null
    context.stopService(Intent(context, KnockLiveLocationService::class.java))
    super.invalidate()
  }
}

private fun Context.hasLocationPermission(): Boolean =
  checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
    checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

class KnockLiveLocationService : Service(), LocationListener {
  companion object {
    private const val CHANNEL = "live-location"
    private const val NOTIFICATION_ID = 8701
    @Volatile var activeId: String? = null
      private set
    @Volatile var requestedId: String? = null
  }

  private data class Share(val id: String, val endpoint: URL, val writer: String, val expiresAt: Long)
  private val worker = Executors.newSingleThreadExecutor()
  private val main = Handler(Looper.getMainLooper())
  private val sending = AtomicBoolean(false)
  private var lastAttempt = -15_000L
  @Volatile private var share: Share? = null
  @Volatile private var request: HttpURLConnection? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val entry = runCatching {
      Share(
        requireNotNull(intent?.getStringExtra("id")),
        URL(requireNotNull(intent?.getStringExtra("endpoint"))),
        requireNotNull(intent?.getStringExtra("writer")),
        intent?.getLongExtra("expiresAt", 0L) ?: 0L,
      )
    }.getOrNull()
    if (entry == null || entry.id != requestedId || entry.expiresAt <= System.currentTimeMillis() || !hasLocationPermission()) {
      stopSelf()
      return START_NOT_STICKY
    }
    try {
      ServiceCompat.startForeground(
        this, NOTIFICATION_ID, sharingNotification(entry.expiresAt),
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0,
      )
      val location = getSystemService(LocationManager::class.java)
      val precise = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
      val providers = (if (precise) listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
        else listOf(LocationManager.NETWORK_PROVIDER)).filter { location.isProviderEnabled(it) }
      if (providers.isEmpty()) {
        stopSelf()
        return START_NOT_STICKY
      }
      share = entry
      activeId = entry.id
      location.removeUpdates(this)
      providers.forEach { location.requestLocationUpdates(it, 10_000L, 0f, this, Looper.getMainLooper()) }
      main.removeCallbacksAndMessages(null)
      main.postDelayed({ stopSelf() }, (entry.expiresAt - System.currentTimeMillis()).coerceAtLeast(0))
    } catch (_: RuntimeException) {
      stopSelf()
    }
    // Starting again after process death requires an explicit Resume in Knock.
    return START_NOT_STICKY
  }

  override fun onLocationChanged(location: Location) {
    val entry = share ?: return
    if (System.currentTimeMillis() >= entry.expiresAt) {
      stopSelf()
      return
    }
    val elapsed = SystemClock.elapsedRealtime()
    if (elapsed - lastAttempt < 12_000 || !sending.compareAndSet(false, true)) return
    lastAttempt = elapsed
    worker.execute {
      var http: HttpURLConnection? = null
      try {
        if (share !== entry || System.currentTimeMillis() >= entry.expiresAt) return@execute
        val stamp = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
          .apply { timeZone = TimeZone.getTimeZone("UTC") }
        val point = JSONObject()
          .put("latitude", location.latitude)
          .put("longitude", location.longitude)
          .put("recordedAt", stamp.format(Date(location.time)))
        if (location.hasAccuracy()) point.put("accuracy", location.accuracy.toDouble())
        http = entry.endpoint.openConnection() as HttpURLConnection
        request = http
        if (share !== entry) return@execute
        http.instanceFollowRedirects = false
        http.requestMethod = "POST"
        http.connectTimeout = 6_000
        http.readTimeout = 6_000
        http.doOutput = true
        http.setRequestProperty("Content-Type", "application/json")
        http.setRequestProperty("x-live-location-writer", entry.writer)
        http.outputStream.use { it.write(point.toString().toByteArray(Charsets.UTF_8)) }
        if (http.responseCode in listOf(401, 403, 404, 410)) {
          main.post { if (share === entry) stopSelf() }
        }
      } catch (_: Exception) {
        // The next live sample supersedes a point missed while offline.
      } finally {
        http?.disconnect()
        request = null
        sending.set(false)
      }
    }
  }

  override fun onProviderDisabled(provider: String) {}
  override fun onProviderEnabled(provider: String) {}
  @Deprecated("Deprecated Android provider callback")
  override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) {}

  override fun onDestroy() {
    if (requestedId == share?.id) requestedId = null
    activeId = null
    share = null
    request?.disconnect()
    main.removeCallbacksAndMessages(null)
    getSystemService(LocationManager::class.java).removeUpdates(this)
    worker.shutdownNow()
    super.onDestroy()
  }

  private fun sharingNotification(expiresAt: Long): Notification {
    val launch = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
    val openApp = PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      getSystemService(NotificationManager::class.java).createNotificationChannel(
        NotificationChannel(CHANNEL, "Live location", NotificationManager.IMPORTANCE_LOW),
      )
      Notification.Builder(this, CHANNEL)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    return builder
      .setSmallIcon(android.R.drawable.ic_menu_mylocation)
      .setContentTitle("Sharing live location")
      .setContentText("Open Knock to manage live sharing.")
      .setWhen(expiresAt)
      .setUsesChronometer(true)
      .setChronometerCountDown(true)
      .setOngoing(true)
      .setContentIntent(openApp)
      .build()
  }
}
