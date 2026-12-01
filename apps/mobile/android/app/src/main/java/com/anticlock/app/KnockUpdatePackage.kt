package com.anticlock.app

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.uimanager.ViewManager
import com.google.firebase.remoteconfig.*

class KnockUpdatePackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(KnockUpdateModule(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

/** Android-only adapter: Firebase owns activation; preferences retain the last valid policy. */
class KnockUpdateModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val preferences = context.getSharedPreferences("knock_update_policy", 0)
  private val config by lazy { FirebaseRemoteConfig.getInstance() }
  private var registration: ConfigUpdateListenerRegistration? = null
  private var listeners = 0
  override fun getName() = "KnockUpdate"

  private fun policy(): MutableMap<String, Any> = mutableMapOf(
    "enabled" to preferences.getBoolean("enabled", false),
    "minimumVersionCode" to preferences.getLong("minimum", 0).toDouble(),
    "storeUrl" to (preferences.getString("url", "") ?: ""),
  )

  override fun getConstants(): MutableMap<String, Any> = mutableMapOf(
    "installedVersionCode" to BuildConfig.VERSION_CODE,
    "packageName" to BuildConfig.APPLICATION_ID,
    "cachedPolicy" to policy(),
  )

  private fun publishActivatedPolicy() {
    val enabledValue = config.getValue("android_force_update_enabled")
    val enabledText = enabledValue.asString().trim().lowercase()
    if (enabledValue.source != FirebaseRemoteConfig.VALUE_SOURCE_REMOTE ||
        enabledText !in listOf("true", "false")) return
    val enabled = enabledText == "true"
    val minimumValue = config.getValue("android_min_supported_version_code")
    val minimum = minimumValue.asString().trim().toDoubleOrNull()
    // A malformed enabled policy must never overwrite a cached blocking policy.
    if (enabled && (minimumValue.source != FirebaseRemoteConfig.VALUE_SOURCE_REMOTE ||
        minimum == null || !minimum.isFinite() || minimum < 1 ||
        minimum > 2100000000 || minimum % 1.0 != 0.0)) return
    preferences.edit()
      .putBoolean("enabled", enabled)
      .putLong("minimum", minimum?.takeIf { it.isFinite() && it >= 0 && it <= 2100000000 }?.toLong() ?: 0)
      .putString("url", config.getString("android_play_store_url"))
      .apply()
    if (listeners > 0 && reactApplicationContext.hasActiveReactInstance()) {
      reactApplicationContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit("KnockUpdatePolicy", Arguments.makeNativeMap(policy()))
    }
  }

  @ReactMethod
  fun addListener(eventName: String) { listeners += 1 }

  @ReactMethod
  fun removeListeners(count: Int) { listeners = (listeners - count).coerceAtLeast(0) }

  @ReactMethod
  fun refresh(promise: Promise) {
    try {
      config.ensureInitialized().addOnCompleteListener { initialized ->
        if (!initialized.isSuccessful) {
          promise.resolve(Arguments.makeNativeMap(policy()))
          return@addOnCompleteListener
        }
        publishActivatedPolicy()
        if (registration == null) {
          registration = config.addOnConfigUpdateListener(object : ConfigUpdateListener {
            override fun onUpdate(update: ConfigUpdate) {
              config.activate().addOnSuccessListener { publishActivatedPolicy() }
            }
            override fun onError(error: FirebaseRemoteConfigException) { /* Keep last valid policy. */ }
          })
        }
        val settings = FirebaseRemoteConfigSettings.Builder()
          .setFetchTimeoutInSeconds(3)
          .setMinimumFetchIntervalInSeconds(60)
          .build()
        config.setConfigSettingsAsync(settings).continueWithTask { config.fetchAndActivate() }
          .addOnCompleteListener {
            publishActivatedPolicy()
            promise.resolve(Arguments.makeNativeMap(policy()))
          }
      }
    } catch (error: Exception) {
      promise.resolve(Arguments.makeNativeMap(policy()))
    }
  }

  override fun invalidate() {
    registration?.remove()
    registration = null
    super.invalidate()
  }
}
