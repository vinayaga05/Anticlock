package com.anticlock.app

import android.graphics.Rect
import android.os.SystemClock
import android.util.Log
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewGroup
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import com.brentvatne.exoplayer.ExoPlayerView
import com.brentvatne.exoplayer.ReactExoplayerView
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.Event
import com.facebook.react.uimanager.util.ReactFindViewUtil
import com.facebook.react.views.scroll.ReactScrollView
import com.facebook.react.views.view.ReactViewGroup
import com.facebook.react.views.view.ReactViewManager
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.sign

class ClipSwipePreviewPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> = emptyList()

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    listOf(ClipSwipePreviewManager())
}

@androidx.annotation.OptIn(markerClass = [UnstableApi::class])
class ClipSwipePreviewManager : ReactViewManager() {
  override fun getName() = "ClipSwipePager"

  override fun getExportedCustomDirectEventTypeConstants(): Map<String, Any> =
    mapOf(ClipPageSettledEvent.NAME to mapOf("registrationName" to "onPageSettled"))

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

private class ClipPageSettledEvent(surfaceId: Int, viewId: Int, private val offset: Double) :
  Event<ClipPageSettledEvent>(surfaceId, viewId) {
  override fun getEventName() = NAME
  override fun canCoalesce() = false
  override fun getEventData() = Arguments.createMap().apply { putDouble("offset", offset) }

  companion object {
    const val NAME = "topClipPageSettled"
  }
}

@androidx.annotation.OptIn(markerClass = [UnstableApi::class])
private class ClipSwipePreviewView(context: ThemedReactContext) : ReactViewGroup(context) {
  private data class Config(val activeId: String, val targetId: String?, val direction: Int, val pageHeight: Double)

  private class Drag(
    val session: Long,
    val activeId: String,
    val scrollView: ReactScrollView,
    val pageIndex: Int,
    val pageHeight: Double,
    val startY: Int,
    val startTouchX: Float,
    val startTouchY: Float,
    val startedAt: Long,
    var lastY: Int,
    var lastAt: Long,
  ) {
    val originY = (pageIndex * pageHeight).roundToInt()
    var velocity = 0f
    var releaseAt: Long? = null
    var targetY: Int? = null
    var moved = false
    var multiTouch = false
    var lastTouchY = startTouchY
    var lastTouchAt = startedAt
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
  private var touchVelocity: VelocityTracker? = null
  private var preview: Preview? = null
  private val checkFrame = Runnable { checkFrame() }

  fun setPreviewConfig(value: ReadableMap?) {
    val next = value?.getString("activeId")?.let { id ->
      Config(id, value.getString("targetId"), value.getInt("direction"), value.getDouble("pageHeight") * density)
    }
    if (next == config) return
    config = next
    val running = preview
    if (running != null && next?.activeId == running.targetId) {
      // The same player has become active. Leave its playhead alone.
      trace("promoted", running)
      preview = null
    } else if (running != null && (next == null || next.targetId != running.targetId || next.direction != running.direction)) {
      resetPreview()
    }
    if (next == null) {
      cancelDrag()
    }
  }

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) beginDrag(event)
    touchVelocity?.addMovement(event)
    // Sample after ScrollView has moved. Taps and seek gestures leave its offset unchanged.
    val handled = super.dispatchTouchEvent(event)
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> if (!handled) cancelDrag()
      MotionEvent.ACTION_MOVE -> {
        drag?.let { current ->
          if (abs(event.rawY - current.lastTouchY) >= density) {
            current.lastTouchY = event.rawY
            current.lastTouchAt = event.eventTime
          }
        }
        sampleDrag(event.eventTime)
      }
      MotionEvent.ACTION_UP -> finishDrag(event)
      MotionEvent.ACTION_CANCEL -> finishDrag(event)
      MotionEvent.ACTION_POINTER_DOWN -> {
        drag?.multiTouch = true
        resetPreview()
      }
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
    val selected = config ?: return
    val scroll = findScrollView(this) ?: return
    val pageHeight = selected.pageHeight
    if (pageHeight <= 0) return
    val startY = scroll.scrollY
    val pageIndex = (startY / pageHeight).roundToInt()
    touchVelocity = VelocityTracker.obtain()
    drag = Drag(
      ++swipeSequence, selected.activeId, scroll, pageIndex, pageHeight,
      startY, event.rawX, event.rawY, event.eventTime, startY, event.eventTime,
    )
  }

  private fun finishDrag(event: MotionEvent) {
    sampleDrag(event.eventTime)
    val tracker = touchVelocity
    tracker?.computeCurrentVelocity(1)
    val velocity = -(tracker?.yVelocity ?: 0f) / density
    tracker?.recycle()
    touchVelocity = null
    val current = drag ?: return
    val scroll = current.scrollView
    val verticalTravel = current.startTouchY - event.rawY
    val travelled = current.startY - current.originY + verticalTravel
    val direction = sign(travelled).toInt()
    val cancelled = current.multiTouch || event.actionMasked == MotionEvent.ACTION_CANCEL
    val terminalTravel = (current.lastTouchY - event.rawY) * direction
    val reversed = velocity * direction <= -0.65f || terminalTravel <= -12 * density
    val elapsed = (event.eventTime - current.startedAt).coerceAtLeast(1)
    val averageSpeed = abs(current.startTouchY - event.rawY) / (elapsed * density)
    // A quick gesture can lose its velocity estimate at UP. Require recent
    // movement so holding a short drag never counts as a flick.
    val quickStroke = elapsed <= 180 && averageSpeed >= 0.65f &&
      (event.eventTime - current.lastTouchAt <= 65 || terminalTravel >= 12 * density)
    val flicked = abs(travelled) >= 24 * density && (velocity * direction >= 0.65f || quickStroke)
    val clearlyVertical = abs(verticalTravel) >= abs(event.rawX - current.startTouchX) * 1.5f
    val advanced = (current.moved || clearlyVertical) && !cancelled && !reversed &&
      (abs(travelled) >= current.pageHeight * 0.36f || flicked)
    if (!current.moved && !advanced && abs(current.startY - current.originY) <= 2) {
      cancelDrag()
      return
    }
    val contentHeight = scroll.getChildAt(0)?.height ?: 0
    val maxY = (contentHeight - scroll.height + scroll.paddingTop + scroll.paddingBottom).coerceAtLeast(0)
    val targetIndex = current.pageIndex + if (advanced) direction else 0
    val targetY = (targetIndex * current.pageHeight).roundToInt().coerceIn(0, maxY)
    val selected = config
    if (targetY != current.originY && selected?.direction == direction) startPreview(current, selected)
    if (targetY == current.originY || preview?.direction != direction) resetPreview()

    // Keep the ScrollView's finger tracking. Replace its free fling before
    // it can draw a frame, then report the one native snap to React.
    scroll.abortAnimation()
    scroll.getFlingAnimator().cancel()
    current.releaseAt = SystemClock.uptimeMillis()
    current.targetY = targetY
    if (scroll.scrollY != targetY) scroll.reactSmoothScrollTo(scroll.scrollX, targetY)
    if (BuildConfig.DEBUG) {
      Log.d("ClipSwipePreview", "session=${current.session} phase=snap_requested origin=${current.originY} " +
        "target=$targetY distanceDp=${travelled / density} velocity=$velocity durationMs=$elapsed")
    }
    scheduleCheck()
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
    if (current.releaseAt == null) current.moved = true
    if (current.multiTouch) return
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
    val current = drag
    val releasedAt = current?.releaseAt
    val targetY = current?.targetY
    if (current != null && releasedAt != null && targetY != null &&
      (current.scrollView.scrollY == targetY || now - releasedAt >= RELEASE_OBSERVE_MS)) {
      val scroll = current.scrollView
      if (scroll.scrollY != targetY) {
        scroll.getFlingAnimator().cancel()
        scroll.scrollTo(scroll.scrollX, targetY)
      }
      drag = null
      UIManagerHelper.getEventDispatcher(context as ThemedReactContext)
        ?.dispatchEvent(ClipPageSettledEvent(UIManagerHelper.getSurfaceId(this), id, scroll.scrollY.toDouble() / density))
    }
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
    if ((preview?.frozen == false) || drag?.releaseAt != null) scheduleCheck()
  }

  private fun scheduleCheck() {
    removeCallbacks(checkFrame)
    postOnAnimation(checkFrame)
  }

  private fun cancelDrag() {
    drag = null
    touchVelocity?.recycle()
    touchVelocity = null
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

  private fun findScrollView(view: View): ReactScrollView? {
    if (view is ReactScrollView) return view
    if (view !is ViewGroup) return null
    for (index in 0 until view.childCount) {
      val scroll = findScrollView(view.getChildAt(index))
      if (scroll != null) return scroll
    }
    return null
  }

  companion object {
    private const val PREVIEW_MEDIA_MS = 220L
    private const val PREVIEW_WALL_MS = 320L
    private const val RELEASE_OBSERVE_MS = 500L
  }
}
