import type { Viewport } from '@xyflow/react'
import {
  classifyCurrentWheelInputMode,
  inferCanvasInputModalityFromWheel,
  isPinchLikeZoomWheelSample,
  type CanvasInputModalityState,
  type DetectedCanvasInputMode,
  type WheelInputSample,
} from '../../utils/inputModality'
import { TRACKPAD_GESTURE_LOCK_GAP_MS, TRACKPAD_PAN_SCROLL_SPEED } from './constants'
import type {
  TrackpadGestureAction,
  TrackpadGestureLockState,
  TrackpadGestureTarget,
} from './types'

export interface ResolveCanvasWheelGestureParams {
  canvasInputModeSetting: 'mouse' | 'trackpad' | 'auto'
  canvasWheelBehaviorSetting: 'zoom' | 'pan'
  resolvedCanvasInputMode: DetectedCanvasInputMode
  inputModalityState: CanvasInputModalityState
  trackpadGestureLock: TrackpadGestureLockState | null
  wheelTarget: TrackpadGestureTarget
  isTargetWithinCanvas: boolean
  wheelZoomModifierKey: 'ctrl' | 'meta' | 'alt'
  sample: WheelInputSample
  lockTimestamp: number
}

export interface CanvasWheelGestureDecision {
  canvasAction: 'pan' | 'zoom' | null
  nextDetectedCanvasInputMode: DetectedCanvasInputMode
  nextInputModalityState: CanvasInputModalityState
  nextTrackpadGestureLock: TrackpadGestureLockState | null
}

function resolveContinuableGestureSession(
  trackpadGestureLock: TrackpadGestureLockState | null,
  lockTimestamp: number,
): TrackpadGestureLockState | null {
  if (trackpadGestureLock === null) {
    return null
  }

  if (trackpadGestureLock.phase === 'settling') {
    return trackpadGestureLock
  }

  if (lockTimestamp - trackpadGestureLock.lastTimestamp > TRACKPAD_GESTURE_LOCK_GAP_MS) {
    return null
  }

  return trackpadGestureLock
}

function resolveFixedModeDecision(
  canvasInputModeSetting: 'mouse' | 'trackpad',
  inputModalityState: CanvasInputModalityState,
): Pick<
  CanvasWheelGestureDecision,
  'nextDetectedCanvasInputMode' | 'nextInputModalityState' | 'nextTrackpadGestureLock'
> {
  return {
    nextDetectedCanvasInputMode: canvasInputModeSetting,
    nextInputModalityState: inputModalityState,
    nextTrackpadGestureLock: null,
  }
}

export function resolveCanvasWheelGesture({
  canvasInputModeSetting,
  canvasWheelBehaviorSetting,
  resolvedCanvasInputMode,
  inputModalityState,
  trackpadGestureLock,
  wheelTarget,
  isTargetWithinCanvas,
  wheelZoomModifierKey,
  sample,
  lockTimestamp,
}: ResolveCanvasWheelGestureParams): CanvasWheelGestureDecision {
  const activeLock = resolveContinuableGestureSession(trackpadGestureLock, lockTimestamp)
  const isPinchZoom = isPinchLikeZoomWheelSample(sample)
  const isZoomModifierPressed =
    wheelZoomModifierKey === 'ctrl'
      ? sample.ctrlKey
      : wheelZoomModifierKey === 'meta'
        ? sample.metaKey
        : sample.altKey
  const isCanvasSurfaceEvent =
    isTargetWithinCanvas && (wheelTarget === 'canvas' || isPinchZoom || isZoomModifierPressed)

  if (canvasInputModeSetting === 'mouse') {
    const fixedModeDecision = resolveFixedModeDecision(canvasInputModeSetting, inputModalityState)

    return {
      canvasAction:
        canvasWheelBehaviorSetting === 'pan' && isCanvasSurfaceEvent
          ? isPinchZoom || isZoomModifierPressed
            ? 'zoom'
            : 'pan'
          : null,
      ...fixedModeDecision,
    }
  }

  let nextInputModalityState = inputModalityState
  let nextDetectedCanvasInputMode: DetectedCanvasInputMode =
    canvasInputModeSetting === 'trackpad' ? 'trackpad' : resolvedCanvasInputMode

  let eventMode: DetectedCanvasInputMode = nextDetectedCanvasInputMode

  if (canvasInputModeSetting === 'auto') {
    const classifiedEventMode = classifyCurrentWheelInputMode(inputModalityState, sample)

    if (isCanvasSurfaceEvent || sample.ctrlKey) {
      nextInputModalityState = inferCanvasInputModalityFromWheel(inputModalityState, sample)
      eventMode =
        classifiedEventMode === 'unknown' ? nextInputModalityState.mode : classifiedEventMode
      nextDetectedCanvasInputMode = eventMode
    } else {
      eventMode = classifiedEventMode === 'unknown' ? resolvedCanvasInputMode : classifiedEventMode
      nextDetectedCanvasInputMode = resolvedCanvasInputMode
    }
  }

  if (eventMode === 'mouse') {
    return {
      canvasAction: isCanvasSurfaceEvent
        ? canvasWheelBehaviorSetting === 'pan'
          ? isPinchZoom || isZoomModifierPressed
            ? 'zoom'
            : 'pan'
          : 'zoom'
        : null,
      nextDetectedCanvasInputMode,
      nextInputModalityState,
      nextTrackpadGestureLock: null,
    }
  }

  const action: TrackpadGestureAction =
    canvasWheelBehaviorSetting === 'pan'
      ? isPinchZoom || isZoomModifierPressed
        ? 'pinch'
        : 'pan'
      : isPinchZoom
        ? 'pinch'
        : 'pan'
  const canContinueCanvasLock =
    activeLock !== null && activeLock.action === action && activeLock.owner === 'canvas'

  if (!isTargetWithinCanvas && !canContinueCanvasLock) {
    return {
      canvasAction: null,
      nextDetectedCanvasInputMode,
      nextInputModalityState,
      nextTrackpadGestureLock: null,
    }
  }

  if (!isCanvasSurfaceEvent && !canContinueCanvasLock) {
    return {
      canvasAction: null,
      nextDetectedCanvasInputMode,
      nextInputModalityState,
      nextTrackpadGestureLock: {
        action,
        owner: wheelTarget,
        phase: 'active',
        lastTimestamp: lockTimestamp,
      },
    }
  }

  const lockedTarget =
    activeLock !== null && activeLock.action === action ? activeLock.owner : 'canvas'
  const nextTrackpadGestureLock: TrackpadGestureLockState = {
    action,
    owner: lockedTarget,
    phase: 'active',
    lastTimestamp: lockTimestamp,
  }

  return {
    canvasAction: lockedTarget === 'canvas' ? (action === 'pan' ? 'pan' : 'zoom') : null,
    nextDetectedCanvasInputMode,
    nextInputModalityState,
    nextTrackpadGestureLock,
  }
}

// The one place that turns a wheel event into a pan (#988). A viewport's `x` and `y` are screen
// pixels, and so are the wheel deltas, so the zoom takes no part: a swipe moves the canvas by
// the distance it asks for on screen, at every zoom.
export function resolveWheelPanViewport(
  viewport: Viewport,
  event: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'shiftKey'>,
  { isMac }: { isMac: boolean },
): Viewport {
  const deltaNormalize = event.deltaMode === 1 ? 20 : 1
  // macOS turns a Shift wheel into a horizontal one itself; elsewhere the canvas does.
  const isShiftedWheel = event.shiftKey && !isMac
  const deltaX = (isShiftedWheel ? event.deltaY : event.deltaX) * deltaNormalize
  const deltaY = isShiftedWheel ? 0 : event.deltaY * deltaNormalize

  return {
    x: viewport.x - deltaX * TRACKPAD_PAN_SCROLL_SPEED,
    y: viewport.y - deltaY * TRACKPAD_PAN_SCROLL_SPEED,
    zoom: viewport.zoom,
  }
}
