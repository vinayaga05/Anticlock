package com.anticlock.app

import android.os.Build
import android.view.View
import android.view.Window
import android.view.WindowInsets
import com.facebook.react.interfaces.ExtraWindowEventListener

internal object KeyboardInsets : ExtraWindowEventListener {
  // React Native Modals have their own window and do not inherit activity insets.
  override fun onExtraWindowCreate(window: Window) = install(window)

  override fun onExtraWindowDestroy(window: Window) = Unit

  fun install(window: Window) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return

    val content = window.findViewById<View>(android.R.id.content) ?: return
    val originalBottomPadding = content.paddingBottom
    val location = IntArray(2)

    fun update(insets: WindowInsets) {
      val imeBottom = insets.getInsets(WindowInsets.Type.ime()).bottom
      val overlap = if (imeBottom > 0 && content.height > 0) {
        content.getLocationOnScreen(location)
        val keyboardTop = window.windowManager.currentWindowMetrics.bounds.bottom - imeBottom
        // Decor may already have resized the content. Only cover the space still obscured.
        (location[1] + content.height - keyboardTop).coerceIn(0, content.height)
      } else {
        0
      }
      val bottomPadding = originalBottomPadding + overlap
      if (content.paddingBottom != bottomPadding) {
        content.setPadding(content.paddingLeft, content.paddingTop, content.paddingRight, bottomPadding)
      }
    }

    content.setOnApplyWindowInsetsListener { view, insets ->
      update(view.rootWindowInsets ?: insets)
      // React Native still needs the original insets for safe areas and keyboard events.
      view.onApplyWindowInsets(insets)
    }
    content.addOnLayoutChangeListener { view, _, _, _, _, _, _, _, _ ->
      view.rootWindowInsets?.let { update(it) }
    }
    content.requestApplyInsets()
  }
}
