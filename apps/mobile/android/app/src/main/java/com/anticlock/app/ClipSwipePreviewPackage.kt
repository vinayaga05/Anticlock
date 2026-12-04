package com.anticlock.app

import android.graphics.Rect
import android.os.SystemClock
import android.util.Log
import android.view.MotionEvent
import android.view.View
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import com.brentvatne.exoplayer.ExoPlayerView
import com.brentvatne.exoplayer.ReactExoplayerView
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.util.ReactFindViewUtil
import com.facebook.react.views.scroll.ReactScrollView
import com.facebook.react.views.view.ReactViewGroup
import com.facebook.react.views.view.ReactViewManager
import kotlin.math.abs

class ClipSwipePreviewPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> = emptyList()

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    listOf(ClipSwipePreviewManager())
}

@androidx.annotation.OptIn(markerClass = [UnstableApi::class])
class ClipSwipePreviewManager : ReactViewManager() {
  override fun getName() = "ClipSwipePreview"

  override fun createViewInstance(context: ThemedReactContext): ReactViewGroup =
    ClipSwipePreviewView(context)

  @ReactProp(name = "previewConfig")
  fun setPreviewConfig(view: ReactViewGroup, value: ReadableMap?) {
    (view as ClipSwipePreviewView).setPreviewConfig(value)
  }

  override fun onDropViewInstance(view: ReactViewGroup) {
    (view as ClipSwipePreviewView).setPreviewConfig(null)
    super.onDropViewInstance(view)
  }
}

@androidx.annotation.OptIn(markerClass = [UnstableApi::class])
private class ClipSwipePreviewView(context: ThemedReactContext) : ReactViewGroup(context) {
  private data class Config(val activeId: String, val targetId: String?, val direction: Int)

  private class Drag(
    val session: Long,
    val activeId: String,
    val scrollView: ReactScrollView,
    val originY: Int,
    val pageHeight: Int,
    var lastY: Int,
    var lastAt: Long,
    var lastTouchY: Float,
  ) {
    var velocity = 0f
    var releaseAt: Long? = null
    var previewStarted = false
  }

  private class Preview(
    val session: Long,
    val targetId: String,
    val direction: Int,
    val view: ReactExoplayerView,
    val player: Player,
    val mediaItem: MediaItem,
    val positionMs: Long,
    val requestedAt: Long,
  ) {
    var frozen = false
  }

  private val density = resources.displayMetrics.density
  private var config: Config? = null
  private var swipeSequence = 0L
  private var drag: Drag? = null
  private var preview: Preview? = null
  private val checkFrame = Runnable { checkFrame() }

  fun setPreviewConfig(value: ReadableMap?) {
    val next = value?.getString("activeId")?.let { id ->
      Config(id, if (value.hasKey("targetId")) value.getString("targetId") else null, value.getInt("direction"))
    }
    if (next == config) return
    val current = config
    config = next
    val running = preview
    if (running != null && next?.activeId == running.targetId) {
      // The same player has become active. Leave its playhead alone.
      trace("promoted", running)
      preview = null
    } else if (running != null && (next == null || next.targetId != running.targetId || next.direction != running.direction)) {
      resetPreview()
    }
    if (current?.activeId != next?.activeId) {
      drag = null
      removeCallbacks(checkFrame)
    }
  }

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) beginDrag(event)
    // Sample after ScrollView has moved. Taps and seek gestures leave its offset unchanged.
    val handled = super.dispatchTouchEvent(event)
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> if (!handled) cancelDrag()
      MotionEvent.ACTION_MOVE -> {
        drag?.lastTouchY = event.rawY
        sampleDrag(event.eventTime)
      }
      MotionEvent.ACTION_UP -> finishDrag(event)
      MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_POINTER_DOWN -> cancelDrag()
    }
    return handled
  }

  override fun onDetachedFromWindow() {
    cancelDrag()
    super.onDetachedFromWindow()
  }

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    if (visibility != View.VISIBLE) cancelDrag()
  }

  private fun beginDrag(event: MotionEvent) {
    cancelDrag()
    val activeId = config?.activeId ?: return
    val active = ReactFindViewUtil.findView(this, activeId) ?: return
    val scroll = scrollAncestor(active) ?: return
    if (scroll.height <= 0) return
    val activeBounds = Rect()
    scroll.offsetDescendantRectToMyCoords(active, activeBounds)
    if (abs(scroll.scrollY - activeBounds.top) > 8 * density) return
    drag = Drag(++swipeSequence, activeId, scroll, activeBounds.top, scroll.height, scroll.scrollY, event.eventTime, event.rawY)
  }

  private fun finishDrag(event: MotionEvent) {
    val at = event.eventTime
    sampleDrag(at)
    val current = drag ?: return
    val selected = config
    val direction = selected?.direction ?: 0
    val distance = (current.lastY - current.originY) * direction
    val lastMovementAge = at - current.lastAt
    val velocity = if (lastMovementAge < 100) current.velocity * direction else 0f
    val halfway = current.pageHeight * 0.5f
    val running = preview
    val terminalTravel = (current.lastTouchY - event.rawY) * direction
    val reversedAtRelease = terminalTravel <= -12 * density
    // A busy pager can miss the final MOVE. Forward travel on ACTION_UP
    // confirms an existing preview even when the last scroll sample is old.
    val completedFlick = running != null && distance >= 16 * density && terminalTravel >= 12 * density
    val confirmed = !reversedAtRelease && (completedFlick || (velocity > -0.65f &&
      (distance >= halfway || (distance >= 16 * density && velocity >= 0.65f))))
    // A delayed release can lack a fresh scroll sample even as native paging
    // proceeds to this target. Preserve its playhead while the snap resolves.
    val awaitingSnap = !reversedAtRelease && running != null && running.targetId == selected?.targetId &&
      running.direction == direction && distance >= 16 * density && velocity >= -0.18f
    if (BuildConfig.DEBUG) {
      val decision = when {
        completedFlick -> "confirmed_terminal_move"
        confirmed -> "confirmed"
        awaitingSnap -> "awaiting_snap"
        else -> "cancelled"
      }
      Log.d("ClipSwipePreview", "session=${current.session} target=${selected?.targetId} phase=release " +
        "decision=$decision offsetDp=${distance / density} velocity=$velocity terminalDp=${terminalTravel / density} " +
        "sampleAgeMs=$lastMovementAge at=${System.currentTimeMillis()}")
    }
    if (confirmed || awaitingSnap) {
      current.releaseAt = SystemClock.uptimeMillis()
      if (confirmed) {
        startPreview(current, selected)
        if (running != null && distance < halfway) {
          // Paging can choose the nearest page despite a confirmed flick.
          // Continue to the prepared page before the backward snap draws.
          val scroll = current.scrollView
          scroll.abortAnimation()
          scroll.reactSmoothScrollTo(scroll.scrollX, current.originY + direction * current.pageHeight)
          trace("snap_forward", running)
        }
      }
      scheduleCheck()
    } else {
      cancelDrag()
    }
  }

  private fun sampleDrag(at: Long) {
    val current = drag ?: return
    val y = current.scrollView.scrollY
    val delta = y - current.lastY
    if (delta == 0) return
    val elapsed = (at - current.lastAt).coerceAtLeast(8)
    current.velocity = delta / (density * elapsed)
    current.lastY = y
    current.lastAt = at
    val selected = config ?: return
    val direction = selected.direction
    val distance = (y - current.originY) * direction
    val speed = current.velocity * direction
    val progress = distance.toFloat() / current.pageHeight
    // After release the pager can move briefly backward before snapping
    // forward. Only a reversal while the finger is down abandons the preview.
    val reversing = current.releaseAt == null && speed < -0.18f
    if (preview != null && (progress <= 0 || reversing || distance > current.pageHeight + 8 * density)) {
      resetPreview()
      return
    }
    val projectedProgress = progress + speed * density * 120 / current.pageHeight
    // A fast, short flick can snap forward even on a tall page whose
    // predicted travel is below the threshold for a slower pull.
    val fastFlick = progress >= 0.22f && speed >= 1.9f
    val projectedLanding = progress >= 0.28f && speed >= 0.65f && projectedProgress >= 0.60f &&
      (progress >= 0.56f || speed >= 1.65f)
    if (progress <= 1f && (fastFlick || projectedLanding)) {
      startPreview(current, selected)
    }
  }

  private fun startPreview(current: Drag, selected: Config?) {
    val targetId = selected?.targetId ?: return
    if (current.previewStarted || current.activeId != selected.activeId || abs(selected.direction) != 1) return
    val view = ReactFindViewUtil.findView(this, targetId) as? ReactExoplayerView ?: return
    if (!view.isAttachedToWindow || scrollAncestor(view) !== current.scrollView) return
    val targetBounds = Rect()
    current.scrollView.offsetDescendantRectToMyCoords(view, targetBounds)
    val expectedY = current.originY + selected.direction * current.pageHeight
    if (abs(targetBounds.top - expectedY) > 8 * density) return
    val player = playerOf(view) ?: return
    val mediaItem = player.currentMediaItem ?: return
    val positionMs = player.currentPosition
    if (player.playbackState != Player.STATE_READY || player.playWhenReady || player.volume != 0f ||
      player.duration - positionMs <= PREVIEW_MEDIA_MS + 50) return

    current.previewStarted = true
    val running = Preview(current.session, targetId, selected.direction, view, player, mediaItem, positionMs, SystemClock.uptimeMillis())
    preview = running
    trace("play_requested", running)
    view.setPausedModifier(false)
    scheduleCheck()
  }

  private fun checkFrame() {
    val now = SystemClock.uptimeMillis()
    val releasedAt = drag?.releaseAt
    if (releasedAt != null && now - releasedAt < RELEASE_OBSERVE_MS) sampleDrag(now)
    val running = preview
    if (running != null && !running.frozen) {
      if (!isSamePlayer(running)) {
        preview = null
      } else if (running.player.currentPosition - running.positionMs >= PREVIEW_MEDIA_MS ||
        now - running.requestedAt >= PREVIEW_WALL_MS) {
        running.frozen = true
        running.view.setPausedModifier(true)
      }
    }
    val current = drag
    if (current != null && releasedAt != null && now - releasedAt >= RELEASE_OBSERVE_MS) {
      if (abs(current.scrollView.scrollY - current.originY) <= 8 * density) resetPreview()
      drag = null
    }
    if ((preview?.frozen == false) || drag?.releaseAt != null) scheduleCheck()
  }

  private fun scheduleCheck() {
    removeCallbacks(checkFrame)
    postOnAnimation(checkFrame)
  }

  private fun cancelDrag() {
    drag = null
    resetPreview()
    removeCallbacks(checkFrame)
  }

  private fun resetPreview() {
    val running = preview ?: return
    preview = null
    if (isSamePlayer(running)) {
      trace("reset", running)
      running.view.setPausedModifier(true)
      if (running.player.currentPosition != running.positionMs) running.view.seekTo(running.positionMs)
    }
  }

  private fun isSamePlayer(running: Preview): Boolean =
    playerOf(running.view) === running.player && running.player.currentMediaItem === running.mediaItem

  private fun trace(phase: String, running: Preview) {
    if (BuildConfig.DEBUG) {
      Log.d("ClipSwipePreview", "session=${running.session} target=${running.targetId} phase=$phase at=${System.currentTimeMillis()}")
    }
  }

  private fun playerOf(view: ReactExoplayerView): Player? {
    for (index in 0 until view.childCount) {
      val child = view.getChildAt(index)
      if (child is ExoPlayerView) return child.getPlayerView().player
    }
    return null
  }

  private fun scrollAncestor(view: View): ReactScrollView? {
    var ancestor = view.parent
    while (ancestor != null && ancestor !== this) {
      if (ancestor is ReactScrollView) return ancestor
      ancestor = ancestor.parent
    }
    return null
  }

  companion object {
    private const val PREVIEW_MEDIA_MS = 220L
    private const val PREVIEW_WALL_MS = 320L
    private const val RELEASE_OBSERVE_MS = 500L
  }
}
