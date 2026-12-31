import React, { useEffect } from 'react'
import { act, render } from '@testing-library/react'
import { ReactFlowProvider, useStoreApi, type Node, type ReactFlowInstance } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalNodeData } from '../../../types'
import { CanvasStoreProvider, useReadCanvasUi } from '../../../store/canvasStoreContext'
import { useWorkspaceCanvasTrackpadGestures } from './useTrackpadGestures'
import { resolveWheelZoomDelta } from './useTrackpadGestures.helpers'
import { TRACKPAD_GESTURE_LOCK_GAP_MS, VIEWPORT_INTERACTION_SETTLE_MS } from '../constants'
import { selectViewportInteractionActive } from '../../terminalNode/reactFlowState'

type Camera = { x: number; y: number; zoom: number }
type FlowStore = ReturnType<typeof useStoreApi<Node<TerminalNodeData>>>

// The detected mode and the capture flag are the canvas store's (#821 item 4), so the test reads
// them from the store the hook writes, through the same names it used when the hook returned them.
type HookResult = ReturnType<typeof useWorkspaceCanvasTrackpadGestures>
type GestureResult = HookResult & {
  detectedCanvasInputMode: 'mouse' | 'trackpad'
  isCanvasWheelGestureCaptureActive: boolean
}
type HarnessProps = {
  inputMode: 'mouse' | 'trackpad' | 'auto'
  wheelBehavior: 'pan' | 'zoom'
  workspaceId: string
}

// The gestures read React Flow's camera when an event arrives (#647 S8). The mock `setViewport`
// writes the store as `setViewport(..., { duration: 0 })` does, and a test moves the store under
// the hook, as a navigation animation moves it. The hook owns the gesture lock, the input modality,
// the detected mode and the capture flag (S8 PR 4): a test sees them through what the hook returns
// and through what its events do.
function mountGestures({
  inputMode = 'trackpad',
  wheelBehavior = 'pan',
  withNode = false,
}: Partial<Pick<HarnessProps, 'inputMode' | 'wheelBehavior'>> & {
  withNode?: boolean
} = {}) {
  const resultRef = { current: null as HookResult | null }
  const readUiRef = { current: null as ReturnType<typeof useReadCanvasUi> | null }
  const storeRef = { current: null as FlowStore | null }
  const canvasRef = { current: null as HTMLDivElement | null }
  const setViewport = vi.fn((viewport: Camera) => {
    storeRef.current?.setState({ transform: [viewport.x, viewport.y, viewport.zoom] })
    return Promise.resolve(true)
  })
  const reactFlow = { setViewport } as unknown as ReactFlowInstance<Node<TerminalNodeData>>

  function TestHarness({
    inputMode: inputModeSetting,
    wheelBehavior: wheelBehaviorSetting,
    workspaceId,
  }: HarnessProps): React.JSX.Element {
    const store = useStoreApi<Node<TerminalNodeData>>()
    const readUi = useReadCanvasUi()
    const result = useWorkspaceCanvasTrackpadGestures({
      workspaceId,
      canvasInputModeSetting: inputModeSetting,
      canvasWheelBehaviorSetting: wheelBehaviorSetting,
      canvasWheelZoomModifierSetting: 'primary',
      canvasRef,
      reactFlow,
    })

    useEffect(() => {
      resultRef.current = result
      readUiRef.current = readUi
      storeRef.current = store
    })

    return (
      <div
        ref={node => {
          canvasRef.current = node
        }}
      >
        {withNode ? (
          <div className="react-flow__node">
            <div data-testid="node-target" />
          </div>
        ) : null}
      </div>
    )
  }

  let props: HarnessProps = { inputMode, wheelBehavior, workspaceId: 'workspace-1' }
  const tree = (): React.JSX.Element => (
    <CanvasStoreProvider workspaceId={props.workspaceId}>
      <ReactFlowProvider>
        <TestHarness {...props} />
      </ReactFlowProvider>
    </CanvasStoreProvider>
  )
  const rendered = render(tree())

  const canvas = canvasRef.current
  const store = storeRef.current
  expect(canvas).not.toBeNull()
  expect(resultRef.current?.handleCanvasWheelCapture).toBeTypeOf('function')
  expect(store).not.toBeNull()

  return {
    canvas: canvas as HTMLDivElement,
    nodeTarget: withNode ? rendered.getByTestId('node-target') : null,
    store: store as FlowStore,
    setViewport,
    result: (): GestureResult => {
      const ui = (readUiRef.current as ReturnType<typeof useReadCanvasUi>)()
      return {
        ...(resultRef.current as HookResult),
        detectedCanvasInputMode: ui.detectedInputMode,
        isCanvasWheelGestureCaptureActive: ui.wheelGestureCaptureActive,
      }
    },
    rerender: (next: Partial<HarnessProps>): void => {
      props = { ...props, ...next }
      rendered.rerender(tree())
    },
    camera: (): Camera => {
      const [x, y, zoom] = (store as FlowStore).getState().transform
      return { x, y, zoom }
    },
    moveCamera: (camera: Camera): void => {
      ;(store as FlowStore).setState({ transform: [camera.x, camera.y, camera.zoom] })
    },
    // Returns the event, so a test can see whether the canvas took it (`preventDefault`).
    wheel: (target: Element | null, overrides: Partial<WheelEvent>): WheelEvent => {
      const event = {
        deltaX: 0,
        deltaY: 0,
        deltaMode: 0,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        timeStamp: 100,
        clientX: 0,
        clientY: 0,
        target,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        ...overrides,
      } as unknown as WheelEvent
      act(() => resultRef.current?.handleCanvasWheelCapture(event))
      return event
    },
    advance: (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms)),
  }
}

function dispatchGesture(
  target: Element,
  type: 'gesturestart' | 'gesturechange' | 'gestureend',
  init: { scale?: number; clientX?: number; clientY?: number; timeStamp?: number } = {},
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true })
  for (const [key, value] of Object.entries(init)) {
    Object.defineProperty(event, key, { value, configurable: true })
  }
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

describe('useWorkspaceCanvasTrackpadGestures', () => {
  beforeEach(() => {
    vi.useFakeTimers()

    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: {
        meta: {
          isTest: true,
          platform: 'darwin',
        },
      },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // The commit point (useCanvasViewportCommit) writes the committed viewport when the camera
  // settles; the gestures only move React Flow's camera and release their lock.
  it('moves the camera once per wheel pan and releases the lock after the gap', async () => {
    const mounted = mountGestures()

    mounted.wheel(mounted.canvas, { deltaX: 100 })

    expect(mounted.setViewport).toHaveBeenCalledTimes(1)
    expect(mounted.camera()).toEqual({ x: -100, y: 0, zoom: 1 })
    expect(mounted.result().isCanvasWheelGestureCaptureActive).toBe(true)

    await mounted.advance(VIEWPORT_INTERACTION_SETTLE_MS)

    expect(mounted.setViewport).toHaveBeenCalledTimes(1)

    await mounted.advance(100)

    expect(mounted.result().isCanvasWheelGestureCaptureActive).toBe(false)
  })

  // Decision 2 of S8: nothing here commits a viewport. A pending timer after an event would be a
  // second commit path next to the commit point.
  it('arms only the interaction flag and the lock gap after a wheel pan or zoom', () => {
    const pan = mountGestures()
    pan.wheel(pan.canvas, { deltaX: 100 })
    // the interaction-active flag and the lock gap
    expect(vi.getTimerCount()).toBe(2)
    vi.clearAllTimers()

    pan.wheel(pan.canvas, { deltaY: -10, ctrlKey: true, clientX: 100, clientY: 50, timeStamp: 900 })
    expect(vi.getTimerCount()).toBe(2)
  })

  it('arms only the interaction flag after a Safari pinch ends', () => {
    const mounted = mountGestures({ inputMode: 'auto', wheelBehavior: 'zoom' })

    dispatchGesture(mounted.canvas, 'gesturestart', { scale: 1, timeStamp: 100 })
    dispatchGesture(mounted.canvas, 'gesturechange', { scale: 2, timeStamp: 116 })
    dispatchGesture(mounted.canvas, 'gestureend')

    expect(vi.getTimerCount()).toBe(1)
  })

  it('handles Safari gesture pinch events by zooming the canvas (and preventing browser zoom)', async () => {
    const mounted = mountGestures({ inputMode: 'auto', wheelBehavior: 'zoom' })

    const startEvent = dispatchGesture(mounted.canvas, 'gesturestart', {
      scale: 1,
      clientX: 100,
      clientY: 50,
      timeStamp: 100,
    })
    expect(startEvent.defaultPrevented).toBe(true)

    const changeEvent = dispatchGesture(mounted.canvas, 'gesturechange', {
      scale: 2,
      clientX: 100,
      clientY: 50,
      timeStamp: 120,
    })
    expect(changeEvent.defaultPrevented).toBe(true)

    expect(mounted.setViewport).toHaveBeenCalledTimes(1)
    expect(mounted.setViewport).toHaveBeenCalledWith({ x: -100, y: -50, zoom: 2 }, { duration: 0 })
    expect(mounted.result().isCanvasWheelGestureCaptureActive).toBe(true)

    await mounted.advance(VIEWPORT_INTERACTION_SETTLE_MS)

    expect(mounted.camera()).toEqual({ x: -100, y: -50, zoom: 2 })

    dispatchGesture(mounted.canvas, 'gestureend')

    expect(mounted.result().isCanvasWheelGestureCaptureActive).toBe(false)
  })

  // The lock is the hook's own: what a test sees of it is the capture flag, which is on while the
  // canvas holds an active session, and whether the canvas takes a wheel that lands on a window.
  it('keeps the canvas as the wheel owner after a gesture gap until pointer intent changes', async () => {
    const mounted = mountGestures({ withNode: true })
    const nodeTarget = mounted.nodeTarget as HTMLElement
    const pointerMove = () =>
      act(() => {
        nodeTarget.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }))
      })

    mounted.wheel(mounted.canvas, { deltaX: 100, timeStamp: 100 })

    await mounted.advance(16)
    pointerMove()
    expect(mounted.result().isCanvasWheelGestureCaptureActive).toBe(true)
    mounted.wheel(nodeTarget, { deltaX: 100, timeStamp: 116 })
    expect(mounted.camera().x).toBe(-200)

    await mounted.advance(TRACKPAD_GESTURE_LOCK_GAP_MS)

    // The session is settling: no longer capturing, but the canvas still owns the next wheel.
    expect(mounted.result().isCanvasWheelGestureCaptureActive).toBe(false)

    const settledWheel = mounted.wheel(nodeTarget, { deltaX: 100, timeStamp: 400 })

    expect(mounted.setViewport).toHaveBeenCalledTimes(3)
    expect(settledWheel.preventDefault).toHaveBeenCalled()
    expect(mounted.result().isCanvasWheelGestureCaptureActive).toBe(true)

    await mounted.advance(TRACKPAD_GESTURE_LOCK_GAP_MS)

    expect(mounted.result().isCanvasWheelGestureCaptureActive).toBe(false)

    pointerMove()

    expect(mounted.result().isCanvasWheelGestureCaptureActive).toBe(false)

    // This is the E2E failure sequence: an idle gap followed by pointer movement
    // intentionally routes the next wheel to the node, without another canvas pan.
    const nodeWheel = mounted.wheel(nodeTarget, { deltaX: 100, timeStamp: 700 })
    expect(mounted.setViewport).toHaveBeenCalledTimes(3)
    expect(mounted.camera().x).toBe(-300)
    expect(nodeWheel.preventDefault).not.toHaveBeenCalled()
  })

  it('keeps viewport interaction active across sparse contiguous wheel gestures', async () => {
    const mounted = mountGestures()

    mounted.wheel(mounted.canvas, { deltaX: 80, timeStamp: 100 })
    expect(selectViewportInteractionActive(mounted.store.getState())).toBe(true)

    await mounted.advance(150)
    expect(selectViewportInteractionActive(mounted.store.getState())).toBe(true)

    mounted.wheel(mounted.canvas, { deltaX: 80, timeStamp: 260 })
    await mounted.advance(150)
    expect(selectViewportInteractionActive(mounted.store.getState())).toBe(true)

    await mounted.advance(VIEWPORT_INTERACTION_SETTLE_MS)
    expect(selectViewportInteractionActive(mounted.store.getState())).toBe(false)
  })

  // #647 S8 (PR 4): the gesture session is the hook's, and a workspace switch ends it there. Both
  // rows are guards: before PR 4 the lifecycle hook did this through the refs it was handed.
  it('a workspace switch ends a canvas-owned gesture: the capture flag is off and the next wheel starts a new session', () => {
    const mounted = mountGestures({ withNode: true })
    const nodeTarget = mounted.nodeTarget as HTMLElement

    mounted.wheel(mounted.canvas, { deltaX: 100, timeStamp: 100 })
    expect(mounted.result().isCanvasWheelGestureCaptureActive).toBe(true)

    mounted.rerender({ workspaceId: 'workspace-2' })

    expect(mounted.result().isCanvasWheelGestureCaptureActive).toBe(false)
    // 16 ms after the last event, the gap has not passed: a session that survived the switch would
    // still own this wheel and pan the canvas. A new session routes it to the window it landed on.
    const afterSwitch = mounted.wheel(nodeTarget, { deltaX: 100, timeStamp: 116 })

    expect(mounted.setViewport).toHaveBeenCalledTimes(1)
    expect(afterSwitch.preventDefault).not.toHaveBeenCalled()
    expect(mounted.camera().x).toBe(-100)
  })

  // The timer that settles the interaction flag is private to the hook and ends with the hook. A
  // switch gives the hook new store commands, which must not end it: React Flow's store is shared
  // across the switch, so a flag left on would defer the pixel-ratio updates until the next wheel.
  it('settles the interaction flag after a switch inside the settle window', async () => {
    const mounted = mountGestures()
    mounted.wheel(mounted.canvas, { deltaX: 100 })
    expect(selectViewportInteractionActive(mounted.store.getState())).toBe(true)

    mounted.rerender({ workspaceId: 'workspace-2' })
    await mounted.advance(VIEWPORT_INTERACTION_SETTLE_MS + 50)

    expect(selectViewportInteractionActive(mounted.store.getState())).toBe(false)
  })

  it('clears the capture flag when the input mode setting changes inside one workspace', () => {
    const mounted = mountGestures({ inputMode: 'trackpad', wheelBehavior: 'pan' })
    mounted.wheel(mounted.canvas, { deltaX: 40, timeStamp: 100 })
    expect(mounted.result().isCanvasWheelGestureCaptureActive).toBe(true)

    mounted.rerender({ inputMode: 'mouse' })

    expect(mounted.result().isCanvasWheelGestureCaptureActive).toBe(false)
  })

  it('a switch keeps the detected input mode: the modality belongs to the device, not to a workspace', () => {
    const mounted = mountGestures({ inputMode: 'auto', wheelBehavior: 'zoom' })

    dispatchGesture(mounted.canvas, 'gesturestart', { scale: 1, timeStamp: 100 })
    expect(mounted.result().detectedCanvasInputMode).toBe('trackpad')

    mounted.rerender({ workspaceId: 'workspace-2' })

    expect(mounted.result().detectedCanvasInputMode).toBe('trackpad')
  })

  it('a fixed input-mode setting resets the detector and the detected mode', () => {
    const mounted = mountGestures({ inputMode: 'auto', wheelBehavior: 'zoom' })
    expect(mounted.result().detectedCanvasInputMode).toBe('mouse')

    dispatchGesture(mounted.canvas, 'gesturestart', { scale: 1, timeStamp: 100 })
    expect(mounted.result().detectedCanvasInputMode).toBe('trackpad')

    mounted.rerender({ inputMode: 'mouse' })
    expect(mounted.result().detectedCanvasInputMode).toBe('mouse')

    mounted.rerender({ inputMode: 'trackpad' })
    expect(mounted.result().detectedCanvasInputMode).toBe('trackpad')

    // Back to auto: the detected mode is where the fixed setting left it, not a stale detection.
    mounted.rerender({ inputMode: 'auto' })
    expect(mounted.result().detectedCanvasInputMode).toBe('trackpad')
    mounted.rerender({ inputMode: 'mouse' })
    mounted.rerender({ inputMode: 'auto' })
    expect(mounted.result().detectedCanvasInputMode).toBe('mouse')
  })

  // The detector is the hook's: a wheel it cannot classify (one small single-axis pixel event)
  // keeps the mode it holds, so what the mode starts as, and what a fixed setting left in the
  // detector, is read off that event.
  it('auto starts as a mouse: an event the detector cannot classify keeps it', () => {
    const mounted = mountGestures({ inputMode: 'auto', wheelBehavior: 'zoom' })

    mounted.wheel(mounted.canvas, { deltaX: 0, deltaY: 3, timeStamp: 1000 })

    expect(mounted.result().detectedCanvasInputMode).toBe('mouse')
  })

  it('a fixed setting leaves its mode in the detector, which the next auto events read', () => {
    const trackpad = mountGestures({ inputMode: 'auto', wheelBehavior: 'zoom' })
    trackpad.rerender({ inputMode: 'trackpad' })
    trackpad.rerender({ inputMode: 'auto' })
    trackpad.wheel(trackpad.canvas, { deltaX: 0, deltaY: 3, timeStamp: 1000 })
    expect(trackpad.result().detectedCanvasInputMode).toBe('trackpad')

    const mouse = mountGestures({ inputMode: 'auto', wheelBehavior: 'zoom' })
    mouse.rerender({ inputMode: 'mouse' })
    mouse.rerender({ inputMode: 'auto' })
    mouse.wheel(mouse.canvas, { deltaX: 0, deltaY: 3, timeStamp: 1000 })
    expect(mouse.result().detectedCanvasInputMode).toBe('mouse')
  })

  // #647 S8: the camera is React Flow's. A navigation animation moves it between events, and a
  // gesture that starts then continues from the camera on screen
  // (docs/ui/VIEWPORT_NAVIGATION_STANDARD.md section 4.1, invariant 2).
  describe('reads the camera React Flow shows when the event arrives', () => {
    it('pans from the camera an animation moved', () => {
      const mounted = mountGestures()

      mounted.moveCamera({ x: -300, y: 0, zoom: 1 })
      mounted.wheel(mounted.canvas, { deltaX: 100 })

      expect(mounted.setViewport).toHaveBeenCalledTimes(1)
      expect(mounted.setViewport).toHaveBeenCalledWith({ x: -400, y: 0, zoom: 1 }, { duration: 0 })
    })

    it('zooms from the camera an animation moved, anchored at the pointer', () => {
      const mounted = mountGestures()
      const camera = { x: -300, y: -40, zoom: 0.8 }
      const event = { deltaY: -10, ctrlKey: true, clientX: 100, clientY: 50 }

      mounted.moveCamera(camera)
      mounted.wheel(mounted.canvas, event)

      expect(mounted.setViewport).toHaveBeenCalledTimes(1)
      const zoom = camera.zoom * Math.pow(2, resolveWheelZoomDelta(event as WheelEvent))
      const [viewport] = mounted.setViewport.mock.calls[0] as [Camera]
      expect(viewport.zoom).toBeCloseTo(zoom, 6)
      // The flow point under the pointer before the zoom stays under it after.
      const flowX = (event.clientX - camera.x) / camera.zoom
      const flowY = (event.clientY - camera.y) / camera.zoom
      expect(viewport.x).toBeCloseTo(event.clientX - flowX * zoom, 6)
      expect(viewport.y).toBeCloseTo(event.clientY - flowY * zoom, 6)
    })

    it('starts a Safari pinch from the camera an animation moved', () => {
      const mounted = mountGestures({ inputMode: 'auto', wheelBehavior: 'zoom' })

      mounted.moveCamera({ x: -300, y: 0, zoom: 1 })
      dispatchGesture(mounted.canvas, 'gesturestart', {
        scale: 1,
        clientX: 100,
        clientY: 50,
        timeStamp: 100,
      })
      dispatchGesture(mounted.canvas, 'gesturechange', {
        scale: 2,
        clientX: 100,
        clientY: 50,
        timeStamp: 120,
      })

      // The flow point (400, 50) was under the pointer; it stays there at zoom 2.
      expect(mounted.setViewport).toHaveBeenCalledWith(
        { x: -700, y: -50, zoom: 2 },
        { duration: 0 },
      )
    })

    it('compares a pinch change with the zoom React Flow shows', () => {
      const mounted = mountGestures({ inputMode: 'auto', wheelBehavior: 'zoom' })

      dispatchGesture(mounted.canvas, 'gesturestart', { scale: 1, timeStamp: 100 })
      mounted.moveCamera({ x: 0, y: 0, zoom: 2 })
      const change = dispatchGesture(mounted.canvas, 'gesturechange', {
        scale: 2,
        timeStamp: 120,
      })

      // The pinch asks for zoom 2, which is where the camera already is: nothing to write.
      expect(mounted.setViewport).not.toHaveBeenCalled()
      expect(change.defaultPrevented).toBe(true)
    })

    it('chains consecutive events without a copy: each event starts where the last ended', () => {
      const mounted = mountGestures()

      mounted.wheel(mounted.canvas, { deltaX: 100, timeStamp: 100 })
      mounted.wheel(mounted.canvas, { deltaX: 100, timeStamp: 116 })
      mounted.wheel(mounted.canvas, { deltaX: 100, timeStamp: 132 })

      expect(mounted.setViewport.mock.calls.map(([viewport]) => viewport.x)).toEqual([
        -100, -200, -300,
      ])
      expect(mounted.camera()).toEqual({ x: -300, y: 0, zoom: 1 })
    })

    // a pinch reads React Flow's camera at its start, then scales that camera;
    // each change is relative to the start, so several changes do not compound, and the flow point
    // first under the fingers follows them.
    it('scales a pinch from the camera at its start across several changes', () => {
      const mounted = mountGestures({ inputMode: 'auto', wheelBehavior: 'zoom' })

      dispatchGesture(mounted.canvas, 'gesturestart', { scale: 1, clientX: 100, clientY: 50 })
      dispatchGesture(mounted.canvas, 'gesturechange', { scale: 1.2, clientX: 100, clientY: 50 })
      dispatchGesture(mounted.canvas, 'gesturechange', { scale: 1.5, clientX: 120, clientY: 50 })

      // The flow point (100, 50) was under the fingers at the start; at zoom 1.5 it sits under them
      // where they are now (120, 50).
      expect(mounted.camera()).toEqual({ x: 120 - 100 * 1.5, y: 50 - 50 * 1.5, zoom: 1.5 })
    })

    // consecutive events of different kinds chain too: the pan starts from the camera the zoom left
    // in React Flow's store, and moves it by the wheel distance alone (#988).
    it('pans after a zoom from the camera React Flow shows', () => {
      const mounted = mountGestures()

      mounted.wheel(mounted.canvas, { deltaY: -50, ctrlKey: true, timeStamp: 100 })
      const zoomed = mounted.camera()
      mounted.wheel(mounted.canvas, { deltaX: 100, timeStamp: 400 })

      expect(zoomed.zoom).not.toBe(1)
      expect(mounted.camera().x).toBeCloseTo(zoomed.x - 100, 6)
    })

    it.each([0.1, 0.5, 1, 2])('pans the same distance on screen at zoom %s (#988)', zoom => {
      const mounted = mountGestures()

      mounted.moveCamera({ x: 30, y: -20, zoom })
      mounted.wheel(mounted.canvas, { deltaX: 240, deltaY: 80 })

      expect(mounted.camera()).toEqual({ x: 30 - 240, y: -20 - 80, zoom })
    })
  })
})
