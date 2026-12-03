package com.anticlock.app

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.ContactsContract
import com.android.installreferrer.api.InstallReferrerClient
import com.android.installreferrer.api.InstallReferrerStateListener
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference

class KnockReferralPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(KnockReferralModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}

private class KnockReferralModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {
  private val picker = AtomicReference<Promise?>(null)
  private val worker = Executors.newSingleThreadExecutor()
  private val main = Handler(Looper.getMainLooper())
  private val pickerRequest = 18292
  private val prefs = context.getSharedPreferences("knock_install_referral", 0)
  private var installClient: InstallReferrerClient? = null
  private val installRequests = mutableListOf<Promise>()
  private val installTimeout = Runnable { finishInstallLookup(null, cache = false) }
  private val codePattern = Regex("[A-Z0-9]{5,16}")

  private val listener = object : BaseActivityEventListener() {
    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
      if (requestCode != pickerRequest) return
      val promise = picker.getAndSet(null) ?: return
      val uri = data?.data
      if (resultCode != Activity.RESULT_OK || uri?.scheme != "content" ||
          uri.authority != ContactsContract.AUTHORITY) {
        promise.resolve(null)
        return
      }
      worker.execute {
        try {
          val phone = context.contentResolver.query(
            uri, arrayOf(ContactsContract.CommonDataKinds.Phone.NUMBER), null, null, null,
          )?.use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) else null }
          promise.resolve(phone)
        } catch (_: Exception) {
          promise.reject("contact_unavailable", "Could not read the selected phone number.")
        }
      }
    }
  }

  init {
    context.addActivityEventListener(listener)
  }

  override fun getName() = "KnockReferral"

  @ReactMethod
  fun pickPhoneContact(promise: Promise) {
    val activity = context.currentActivity
    if (activity == null || !picker.compareAndSet(null, promise)) {
      promise.reject("picker_unavailable", "Could not open Contacts.")
      return
    }
    activity.runOnUiThread {
      try {
        activity.startActivityForResult(Intent(Intent.ACTION_PICK).apply {
          type = ContactsContract.CommonDataKinds.Phone.CONTENT_TYPE
        }, pickerRequest)
      } catch (_: Exception) {
        picker.getAndSet(null)?.reject("picker_unavailable", "Could not open Contacts.")
      }
    }
  }

  @ReactMethod
  fun getInstallReferralCode(promise: Promise) {
    main.post {
      if (prefs.getBoolean("checked", false)) {
        promise.resolve(prefs.getString("code", null))
        return@post
      }
      installRequests.add(promise)
      if (installClient != null) return@post
      val client = InstallReferrerClient.newBuilder(context.applicationContext).build()
      installClient = client
      main.postDelayed(installTimeout, 2500)
      try {
        client.startConnection(object : InstallReferrerStateListener {
          override fun onInstallReferrerSetupFinished(responseCode: Int) {
            main.post {
              if (installClient !== client) return@post
              when (responseCode) {
                InstallReferrerClient.InstallReferrerResponse.OK -> {
                  try {
                    val raw = client.installReferrer.installReferrer
                    val code = Uri.parse("https://site.anticlock.online/?$raw")
                      .getQueryParameter("referralCode")?.uppercase(Locale.ROOT)
                      ?.takeIf(codePattern::matches)
                    finishInstallLookup(code, cache = true)
                  } catch (_: Exception) {
                    finishInstallLookup(null, cache = false)
                  }
                }
                InstallReferrerClient.InstallReferrerResponse.FEATURE_NOT_SUPPORTED ->
                  finishInstallLookup(null, cache = true)
                else -> finishInstallLookup(null, cache = false)
              }
            }
          }

          override fun onInstallReferrerServiceDisconnected() {
            main.post {
              if (installClient === client) finishInstallLookup(null, cache = false)
            }
          }
        })
      } catch (_: Exception) {
        finishInstallLookup(null, cache = false)
      }
    }
  }

  private fun finishInstallLookup(code: String?, cache: Boolean) {
    main.removeCallbacks(installTimeout)
    runCatching { installClient?.endConnection() }
    installClient = null
    if (cache) prefs.edit().putBoolean("checked", true).putString("code", code).apply()
    installRequests.forEach { it.resolve(code) }
    installRequests.clear()
  }

  override fun invalidate() {
    context.removeActivityEventListener(listener)
    picker.getAndSet(null)?.resolve(null)
    worker.shutdown()
    main.post { finishInstallLookup(null, cache = false) }
    super.invalidate()
  }
}
