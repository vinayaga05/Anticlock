package com.anticlock.app

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.ContactsContract
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference

class KnockChatContactsPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(KnockChatContactsModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}

private class KnockChatContactsModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {
  private val active = AtomicReference<Promise?>(null)
  private val workers = Executors.newSingleThreadExecutor()
  private val request = 18291

  private val pickerListener = object : BaseActivityEventListener() {
    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
      if (requestCode != request) return
      val promise = active.getAndSet(null) ?: return
      val uri = data?.data?.takeIf { it.scheme == "content" && it.authority == ContactsContract.AUTHORITY }
      if (resultCode != Activity.RESULT_OK || uri == null) {
        promise.resolve(null)
        return
      }
      workers.execute { readContact(uri, promise) }
    }
  }

  init {
    context.addActivityEventListener(pickerListener)
  }

  override fun getName() = "KnockChatContacts"

  @ReactMethod
  fun pick(promise: Promise) {
    val activity = context.currentActivity
    if (activity == null || !active.compareAndSet(null, promise)) {
      promise.reject("picker_unavailable", "Could not open Contacts.")
      return
    }
    activity.runOnUiThread {
      try {
        activity.startActivityForResult(Intent(Intent.ACTION_PICK, ContactsContract.Contacts.CONTENT_URI), request)
      } catch (_: Exception) {
        active.getAndSet(null)?.reject("picker_unavailable", "Could not open Contacts.")
      }
    }
  }

  private fun readContact(uri: Uri, promise: Promise) {
    try {
      val resolver = context.contentResolver
      val row = resolver.query(uri, arrayOf(ContactsContract.Contacts._ID, ContactsContract.Contacts.DISPLAY_NAME), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) Pair(cursor.getString(0), cursor.getString(1)) else null
      } ?: throw IllegalStateException()

      val phones = contactValues(ContactsContract.CommonDataKinds.Phone.CONTENT_URI, ContactsContract.CommonDataKinds.Phone.NUMBER, row.first)
      val emails = contactValues(ContactsContract.CommonDataKinds.Email.CONTENT_URI, ContactsContract.CommonDataKinds.Email.ADDRESS, row.first)
      promise.resolve(Arguments.createMap().apply {
        putString("displayName", row.second)
        putArray("phones", Arguments.fromList(phones))
        putArray("emails", Arguments.fromList(emails))
      })
    } catch (_: Exception) {
      promise.reject("contact_unavailable", "Could not read this contact.")
    }
  }

  private fun contactValues(uri: Uri, column: String, contactId: String): List<String> {
    val values = linkedSetOf<String>()
    context.contentResolver.query(
      uri, arrayOf(column), "${ContactsContract.Data.CONTACT_ID} = ?", arrayOf(contactId), null,
    )?.use { cursor ->
      while (values.size < 10 && cursor.moveToNext()) {
        cursor.getString(0)?.trim()?.takeIf { it.isNotEmpty() }?.let(values::add)
      }
    }
    return values.toList()
  }

  override fun invalidate() {
    context.removeActivityEventListener(pickerListener)
    active.getAndSet(null)?.resolve(null)
    workers.shutdown()
    super.invalidate()
  }
}
