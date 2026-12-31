import { describe, expect, it } from 'vitest'
import {
  createCanvasInputModalityState,
  type WheelInputSample,
} from '../../../src/contexts/workspace/presentation/renderer/utils/inputModality'
import {
  resolveCanvasWheelGesture,
  resolveWheelPanViewport,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/wheelGestures'

function sample(overrides: Partial<WheelInputSample> = {}): WheelInputSample {
  return {
    deltaX: 0,
    deltaY: 0,
    deltaMode: 0,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    timeStamp: 100,
    ...overrides,
  }
}

describe('canvas wheel gesture decisions', () => {
  it('zooms canvas on a strong mouse-wheel event in auto mode', () => {
    const decision = resolveCanvasWheelGesture({
      canvasInputModeSetting: 'auto',
      canvasWheelBehaviorSetting: 'zoom',
      wheelZoomModifierKey: 'meta',
      resolvedCanvasInputMode: 'trackpad',
      inputModalityState: createCanvasInputModalityState('trackpad'),
      trackpadGestureLock: null,
      wheelTarget: 'canvas',
      isTargetWithinCanvas: true,
      sample: sample({ deltaY: -120, timeStamp: 2400 }),
      lockTimestamp: 2400,
    })

    expect(decision.canvasAction).toBe('zoom')
    expect(decision.nextDetectedCanvasInputMode).toBe('mouse')
    expect(decision.nextTrackpadGestureLock).toBeNull()
  })

  it('zooms canvas on a noisy large mouse-wheel event after trackpad mode', () => {
    const decision = resolveCanvasWheelGesture({
      canvasInputModeSetting: 'auto',
      canvasWheelBehaviorSetting: 'zoom',
      wheelZoomModifierKey: 'meta',
      resolvedCanvasInputMode: 'trackpad',
      inputModalityState: createCanvasInputModalityState('trackpad'),
      trackpadGestureLock: null,
      wheelTarget: 'canvas',
      isTargetWithinCanvas: true,
      sample: sample({ deltaX: 2.5, deltaY: -96, timeStamp: 2416 }),
      lockTimestamp: 2416,
    })

    expect(decision.canvasAction).toBe('zoom')
    expect(decision.nextDetectedCanvasInputMode).toBe('mouse')
    expect(decision.nextTrackpadGestureLock).toBeNull()
  })

  it('pans canvas on a strong dual-axis gesture-like scroll in auto mode', () => {
    const decision = resolveCanvasWheelGesture({
      canvasInputModeSetting: 'auto',
      canvasWheelBehaviorSetting: 'zoom',
      wheelZoomModifierKey: 'meta',
      resolvedCanvasInputMode: 'mouse',
      inputModalityState: createCanvasInputModalityState('mouse'),
      trackpadGestureLock: null,
      wheelTarget: 'canvas',
      isTargetWithinCanvas: true,
      sample: sample({ deltaX: 6.5, deltaY: 9.25, timeStamp: 180 }),
      lockTimestamp: 180,
    })

    expect(decision.canvasAction).toBe('pan')
    expect(decision.nextDetectedCanvasInputMode).toBe('trackpad')
    expect(decision.nextTrackpadGestureLock).toMatchObject({
      action: 'pan',
      owner: 'canvas',
      phase: 'active',
    })
  })

  it('keeps mouse zoom on a single ambiguous vertical pixel wheel sample', () => {
    const decision = resolveCanvasWheelGesture({
      canvasInputModeSetting: 'auto',
      canvasWheelBehaviorSetting: 'zoom',
      wheelZoomModifierKey: 'meta',
      resolvedCanvasInputMode: 'mouse',
      inputModalityState: createCanvasInputModalityState('mouse'),
      trackpadGestureLock: null,
      wheelTarget: 'canvas',
      isTargetWithinCanvas: true,
      sample: sample({ deltaY: 4.5, timeStamp: 260 }),
      lockTimestamp: 260,
    })

    expect(decision.canvasAction).toBe('zoom')
    expect(decision.nextDetectedCanvasInputMode).toBe('mouse')
    expect(decision.nextInputModalityState.gestureLikeEventCount).toBe(0)
    expect(decision.nextTrackpadGestureLock).toBeNull()
  })

  it('keeps ambiguous vertical wheel bursts in mouse zoom mode', () => {
    const firstDecision = resolveCanvasWheelGesture({
      canvasInputModeSetting: 'auto',
      canvasWheelBehaviorSetting: 'zoom',
      wheelZoomModifierKey: 'meta',
      resolvedCanvasInputMode: 'mouse',
      inputModalityState: createCanvasInputModalityState('mouse'),
      trackpadGestureLock: null,
      wheelTarget: 'canvas',
      isTargetWithinCanvas: true,
      sample: sample({ deltaY: 4.5, timeStamp: 300 }),
      lockTimestamp: 300,
    })

    const secondDecision = resolveCanvasWheelGesture({
      canvasInputModeSetting: 'auto',
      canvasWheelBehaviorSetting: 'zoom',
      wheelZoomModifierKey: 'meta',
      resolvedCanvasInputMode: firstDecision.nextDetectedCanvasInputMode,
      inputModalityState: firstDecision.nextInputModalityState,
      trackpadGestureLock: firstDecision.nextTrackpadGestureLock,
      wheelTarget: 'canvas',
      isTargetWithinCanvas: true,
      sample: sample({ deltaY: 4.25, timeStamp: 316 }),
      lockTimestamp: 316,
    })

    expect(firstDecision.canvasAction).toBe('zoom')
    expect(secondDecision.canvasAction).toBe('zoom')
    expect(secondDecision.nextDetectedCanvasInputMode).toBe('mouse')
    expect(secondDecision.nextTrackpadGestureLock).toBeNull()
  })

  it('promotes repeated dual-axis gesture bursts to trackpad pan', () => {
    const firstDecision = resolveCanvasWheelGesture({
      canvasInputModeSetting: 'auto',
      canvasWheelBehaviorSetting: 'zoom',
      wheelZoomModifierKey: 'meta',
      resolvedCanvasInputMode: 'mouse',
      inputModalityState: createCanvasInputModalityState('mouse'),
      trackpadGestureLock: null,
      wheelTarget: 'canvas',
      isTargetWithinCanvas: true,
      sample: sample({ deltaX: 4, deltaY: 20, timeStamp: 300 }),
      lockTimestamp: 300,
    })

    const secondDecision = resolveCanvasWheelGesture({
      canvasInputModeSetting: 'auto',
      canvasWheelBehaviorSetting: 'zoom',
      wheelZoomModifierKey: 'meta',
      resolvedCanvasInputMode: firstDecision.nextDetectedCanvasInputMode,
      inputModalityState: firstDecision.nextInputModalityState,
      trackpadGestureLock: firstDecision.nextTrackpadGestureLock,
      wheelTarget: 'canvas',
      isTargetWithinCanvas: true,
      sample: sample({ deltaX: 5, deltaY: 20, timeStamp: 316 }),
      lockTimestamp: 316,
    })

    expect(firstDecision.canvasAction).toBe('zoom')
    expect(secondDecision.canvasAction).toBe('pan')
    expect(secondDecision.nextDetectedCanvasInputMode).toBe('trackpad')
    expect(secondDecision.nextTrackpadGestureLock).toMatchObject({
      action: 'pan',
      owner: 'canvas',
      phase: 'active',
    })
  })

  it('does not let child scrolling pollute canvas auto detection', () => {
    const decision = resolveCanvasWheelGesture({
      canvasInputModeSetting: 'auto',
      canvasWheelBehaviorSetting: 'zoom',
      wheelZoomModifierKey: 'meta',
      resolvedCanvasInputMode: 'trackpad',
      inputModalityState: createCanvasInputModalityState('trackpad'),
      trackpadGestureLock: null,
      wheelTarget: 'node',
      isTargetWithinCanvas: true,
      sample: sample({ deltaY: -120, timeStamp: 2200 }),
      lockTimestamp: 2200,
    })

    expect(decision.canvasAction).toBeNull()
    expect(decision.nextDetectedCanvasInputMode).toBe('trackpad')
    expect(decision.nextTrackpadGestureLock).toBeNull()
  })

  it('keeps a contiguous trackpad pan locked to the canvas across node hover', () => {
    const decision = resolveCanvasWheelGesture({
      canvasInputModeSetting: 'auto',
      canvasWheelBehaviorSetting: 'zoom',
      wheelZoomModifierKey: 'meta',
      resolvedCanvasInputMode: 'trackpad',
      inputModalityState: createCanvasInputModalityState('trackpad'),
      trackpadGestureLock: {
        action: 'pan',
        owner: 'canvas',
        phase: 'active',
        lastTimestamp: 100,
      },
      wheelTarget: 'node',
      isTargetWithinCanvas: true,
      sample: sample({ deltaX: 4.75, deltaY: 5.5, timeStamp: 180 }),
      lockTimestamp: 180,
    })

    expect(decision.canvasAction).toBe('pan')
    expect(decision.nextDetectedCanvasInputMode).toBe('trackpad')
    expect(decision.nextTrackpadGestureLock).toMatchObject({
      action: 'pan',
      owner: 'canvas',
      phase: 'active',
      lastTimestamp: 180,
    })
  })

  it('keeps the canvas as the preferred wheel owner after the gesture settles', () => {
    const decision = resolveCanvasWheelGesture({
      canvasInputModeSetting: 'trackpad',
      canvasWheelBehaviorSetting: 'zoom',
      wheelZoomModifierKey: 'meta',
      resolvedCanvasInputMode: 'trackpad',
      inputModalityState: createCanvasInputModalityState('trackpad'),
      trackpadGestureLock: {
        action: 'pan',
        owner: 'canvas',
        phase: 'settling',
        lastTimestamp: 100,
      },
      wheelTarget: 'node',
      isTargetWithinCanvas: true,
      sample: sample({ deltaX: 4.75, deltaY: 5.5, timeStamp: 520 }),
      lockTimestamp: 520,
    })

    expect(decision.canvasAction).toBe('pan')
    expect(decision.nextDetectedCanvasInputMode).toBe('trackpad')
    expect(decision.nextTrackpadGestureLock).toMatchObject({
      action: 'pan',
      owner: 'canvas',
      phase: 'active',
      lastTimestamp: 520,
    })
  })

  it('pans canvas on a mouse wheel event in pan mode', () => {
    const decision = resolveCanvasWheelGesture({
      canvasInputModeSetting: 'auto',
      canvasWheelBehaviorSetting: 'pan',
      wheelZoomModifierKey: 'meta',
      resolvedCanvasInputMode: 'mouse',
      inputModalityState: createCanvasInputModalityState('mouse'),
      trackpadGestureLock: null,
      wheelTarget: 'canvas',
      isTargetWithinCanvas: true,
      sample: sample({ deltaY: -120, timeStamp: 2400 }),
      lockTimestamp: 2400,
    })

    expect(decision.canvasAction).toBe('pan')
    expect(decision.nextDetectedCanvasInputMode).toBe('mouse')
  })

  it('zooms canvas on cmd/meta + mouse wheel in pan mode', () => {
    const decision = resolveCanvasWheelGesture({
      canvasInputModeSetting: 'auto',
      canvasWheelBehaviorSetting: 'pan',
      wheelZoomModifierKey: 'meta',
      resolvedCanvasInputMode: 'mouse',
      inputModalityState: createCanvasInputModalityState('mouse'),
      trackpadGestureLock: null,
      wheelTarget: 'canvas',
      isTargetWithinCanvas: true,
      sample: sample({ deltaY: -120, metaKey: true, timeStamp: 2400 }),
      lockTimestamp: 2400,
    })

    expect(decision.canvasAction).toBe('zoom')
    expect(decision.nextDetectedCanvasInputMode).toBe('mouse')
  })

  it('zooms on ctrl + wheel input in pan mode even when the modifier is cmd/meta', () => {
    const decision = resolveCanvasWheelGesture({
      canvasInputModeSetting: 'auto',
      canvasWheelBehaviorSetting: 'pan',
      wheelZoomModifierKey: 'meta',
      resolvedCanvasInputMode: 'mouse',
      inputModalityState: createCanvasInputModalityState('mouse'),
      trackpadGestureLock: null,
      wheelTarget: 'canvas',
      isTargetWithinCanvas: true,
      sample: sample({ deltaY: -120, ctrlKey: true, timeStamp: 2400 }),
      lockTimestamp: 2400,
    })

    expect(decision.canvasAction).toBe('zoom')
    expect(decision.nextDetectedCanvasInputMode).toBe('mouse')
  })

  it('still zooms canvas on pinch-like wheel events in pan mode', () => {
    const decision = resolveCanvasWheelGesture({
      canvasInputModeSetting: 'auto',
      canvasWheelBehaviorSetting: 'pan',
      wheelZoomModifierKey: 'meta',
      resolvedCanvasInputMode: 'mouse',
      inputModalityState: createCanvasInputModalityState('mouse'),
      trackpadGestureLock: null,
      wheelTarget: 'canvas',
      isTargetWithinCanvas: true,
      sample: sample({ deltaY: -2.5, ctrlKey: true, timeStamp: 2400 }),
      lockTimestamp: 2400,
    })

    expect(decision.canvasAction).toBe('zoom')
    expect(decision.nextDetectedCanvasInputMode).toBe('trackpad')
  })

  it('zooms canvas on pinch-like wheel events even when the target is a node', () => {
    const decision = resolveCanvasWheelGesture({
      canvasInputModeSetting: 'auto',
      canvasWheelBehaviorSetting: 'zoom',
      wheelZoomModifierKey: 'meta',
      resolvedCanvasInputMode: 'trackpad',
      inputModalityState: createCanvasInputModalityState('trackpad'),
      trackpadGestureLock: null,
      wheelTarget: 'node',
      isTargetWithinCanvas: true,
      sample: sample({ deltaY: -2.5, ctrlKey: true, timeStamp: 2400 }),
      lockTimestamp: 2400,
    })

    expect(decision.canvasAction).toBe('zoom')
    expect(decision.nextDetectedCanvasInputMode).toBe('trackpad')
    expect(decision.nextTrackpadGestureLock).toMatchObject({
      action: 'pinch',
      owner: 'canvas',
      phase: 'active',
    })
  })
})

// #988: a viewport's x and y are screen pixels, as wheel deltas are, and the canvas moves by exactly
// the distance the wheel asks for.
describe('canvas wheel pan', () => {
  const wheel = { deltaX: 240, deltaY: 80, deltaMode: 0, shiftKey: false }

  it.each([0.1, 0.5, 1, 2])('moves as far as the wheel asks on screen at zoom %s', zoom => {
    expect(resolveWheelPanViewport({ x: 30, y: -20, zoom }, wheel, { isMac: true })).toEqual({
      x: 30 - 240,
      y: -20 - 80,
      zoom,
    })
  })

  it('counts a line of a line-mode wheel as 20 pixels', () => {
    const viewport = { x: 0, y: 0, zoom: 2 }
    const lines = { ...wheel, deltaX: 3, deltaY: 1, deltaMode: 1 }

    expect(resolveWheelPanViewport(viewport, lines, { isMac: false })).toEqual({
      x: -60,
      y: -20,
      zoom: 2,
    })
  })

  it('turns a Shift wheel sideways except on macOS, which does so itself', () => {
    const viewport = { x: 0, y: 0, zoom: 0.5 }
    const shifted = { ...wheel, deltaX: 0, shiftKey: true }

    expect(resolveWheelPanViewport(viewport, shifted, { isMac: false })).toEqual({
      x: -80,
      y: 0,
      zoom: 0.5,
    })
    expect(resolveWheelPanViewport(viewport, shifted, { isMac: true })).toEqual({
      x: 0,
      y: -80,
      zoom: 0.5,
    })
  })
})
