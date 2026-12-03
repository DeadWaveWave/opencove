import { act, render } from '@testing-library/react'
import { ReactFlowProvider, type Node, type ReactFlowInstance } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalNodeData } from '../../../types'
import { CanvasStoreProvider, useReadCanvasUi } from '../../../store/canvasStoreContext'
import { resolveCanvasInputMode } from '../../../utils/inputModality'
import { useWorkspaceCanvasInputMode } from './useCanvasInputMode'

type Result = ReturnType<typeof useWorkspaceCanvasInputMode> & {
  readUi: ReturnType<typeof useReadCanvasUi>
}
type Setting = { mode: 'mouse' | 'trackpad' | 'auto'; behavior: 'pan' | 'zoom' }

function mount(initial: Setting) {
  const out = { current: null as Result | null }
  const canvasRef = { current: null as HTMLDivElement | null }
  const reactFlow = { setViewport: vi.fn(async () => true) } as unknown as ReactFlowInstance<
    Node<TerminalNodeData>
  >
  function H({ setting }: { setting: Setting }) {
    const readUi = useReadCanvasUi()
    out.current = {
      readUi,
      ...useWorkspaceCanvasInputMode({
        workspaceId: 'w1',
        canvasInputModeSetting: setting.mode,
        canvasWheelBehaviorSetting: setting.behavior,
        canvasWheelZoomModifierSetting: 'primary',
        canvasRef,
        reactFlow,
      }),
    }
    return (
      <div
        ref={el => {
          canvasRef.current = el
        }}
      />
    )
  }
  const tree = (s: Setting) => (
    <CanvasStoreProvider workspaceId="w1">
      <ReactFlowProvider>
        <H setting={s} />
      </ReactFlowProvider>
    </CanvasStoreProvider>
  )
  const r = render(tree(initial))
  return { r, out, set: (s: Setting) => r.rerender(tree(s)), canvas: () => canvasRef.current! }
}

function wheel(target: Element, o: Partial<WheelEvent>): WheelEvent {
  return {
    deltaX: 0,
    deltaY: 0,
    deltaMode: 0,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    timeStamp: 100,
    target,
    clientX: 0,
    clientY: 0,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...o,
  } as unknown as WheelEvent
}

// What the canvas renders is derived from the detected mode in the store and the setting (#821 item 4).
const resolved = (m: ReturnType<typeof mount>, setting: Setting) =>
  resolveCanvasInputMode(setting.mode, m.out.current!.readUi().detectedInputMode)

describe('useWorkspaceCanvasInputMode derives what the canvas renders from the gesture hook (S8 PR 4)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: { meta: { platform: 'darwin' } },
    })
  })
  afterEach(() => vi.useRealTimers())

  it.each([
    [{ mode: 'auto', behavior: 'zoom' }, 'mouse', false, true],
    [{ mode: 'trackpad', behavior: 'zoom' }, 'trackpad', true, true],
    [{ mode: 'mouse', behavior: 'zoom' }, 'mouse', false, false],
    [{ mode: 'mouse', behavior: 'pan' }, 'mouse', false, true],
  ] as const)('%j resolves %s, trackpad %s, manual %s', (setting, expected, trackpad, manual) => {
    const m = mount(setting as Setting)
    expect(resolved(m, setting as Setting)).toBe(expected)
    expect(m.out.current!.readIsTrackpadCanvasMode()).toBe(trackpad)
    expect(m.out.current!.useManualCanvasWheelGestures).toBe(manual)
  })

  it('auto follows what the detector sees: a pinch wheel makes it a trackpad', () => {
    const m = mount({ mode: 'auto', behavior: 'zoom' })
    act(() =>
      m.out.current!.handleCanvasWheelCapture(
        wheel(m.canvas(), { ctrlKey: true, deltaY: -4, timeStamp: 100 }),
      ),
    )
    expect(resolved(m, { mode: 'auto', behavior: 'zoom' })).toBe('trackpad')
    expect(m.out.current!.readIsTrackpadCanvasMode()).toBe(true)
  })

  it('hands the capture flag of the gesture session on', () => {
    const m = mount({ mode: 'trackpad', behavior: 'pan' })
    expect(m.out.current!.readUi().wheelGestureCaptureActive).toBe(false)
    act(() =>
      m.out.current!.handleCanvasWheelCapture(wheel(m.canvas(), { deltaX: 40, timeStamp: 100 })),
    )
    expect(m.out.current!.readUi().wheelGestureCaptureActive).toBe(true)
  })
})
