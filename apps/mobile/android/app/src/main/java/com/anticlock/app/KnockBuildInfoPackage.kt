package com.anticlock.app

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.uimanager.ViewManager

class KnockBuildInfoPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(KnockBuildInfoModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}

private class KnockBuildInfoModule(context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {
  override fun getName() = "KnockBuildInfo"

  override fun getConstants(): Map<String, Any> = mapOf(
    "staging" to (BuildConfig.BUILD_TYPE == "staging"),
    "version" to BuildConfig.VERSION_NAME,
    "build" to BuildConfig.VERSION_CODE.toString(),
    "applicationId" to BuildConfig.APPLICATION_ID,
    "stagingApiOrigin" to BuildConfig.STAGING_API_ORIGIN,
  )
}
