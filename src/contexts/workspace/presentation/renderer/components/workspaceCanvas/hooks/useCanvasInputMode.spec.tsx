import { act, render } from '@testing-library/react'
import { ReactFlowProvider, type Node, type ReactFlowInstance } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalNodeData } from '../../../types'
import { useWorkspaceCanvasInputMode } from './useCanvasInputMode'

type Result = ReturnType<typeof useWorkspaceCanvasInputMode>
type Setting = { mode: 'mouse' | 'trackpad' | 'auto'; behavior: 'pan' | 'zoom' }

function mount(initial: Setting) {
  const out = { current: null as Result | null }
  const canvasRef = { current: null as HTMLDivElement | null }
  const reactFlow = { setViewport: vi.fn(async () => true) } as unknown as ReactFlowInstance<
    Node<TerminalNodeData>
  >
  function H({ setting }: { setting: Setting }) {
    out.current = useWorkspaceCanvasInputMode({
      workspaceId: 'w1',
      canvasInputModeSetting: setting.mode,
      canvasWheelBehaviorSetting: setting.behavior,
      canvasWheelZoomModifierSetting: 'primary',
      canvasRef,
      reactFlow,
    })
    return (
      <div
        ref={el => {
          canvasRef.current = el
        }}
      />
    )
  }
  const tree = (s: Setting) => (
    <ReactFlowProvider>
      <H setting={s} />
    </ReactFlowProvider>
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
  ] as const)('%j resolves %s, trackpad %s, manual %s', (setting, resolved, trackpad, manual) => {
    const m = mount(setting as Setting)
    expect(m.out.current!.resolvedCanvasInputMode).toBe(resolved)
    expect(m.out.current!.isTrackpadCanvasMode).toBe(trackpad)
    expect(m.out.current!.useManualCanvasWheelGestures).toBe(manual)
  })

  it('auto follows what the detector sees: a pinch wheel makes it a trackpad', () => {
    const m = mount({ mode: 'auto', behavior: 'zoom' })
    act(() =>
      m.out.current!.handleCanvasWheelCapture(
        wheel(m.canvas(), { ctrlKey: true, deltaY: -4, timeStamp: 100 }),
      ),
    )
    expect(m.out.current!.resolvedCanvasInputMode).toBe('trackpad')
    expect(m.out.current!.isTrackpadCanvasMode).toBe(true)
  })

  it('hands the capture flag of the gesture session on', () => {
    const m = mount({ mode: 'trackpad', behavior: 'pan' })
    expect(m.out.current!.isCanvasWheelGestureCaptureActive).toBe(false)
    act(() =>
      m.out.current!.handleCanvasWheelCapture(wheel(m.canvas(), { deltaX: 40, timeStamp: 100 })),
    )
    expect(m.out.current!.isCanvasWheelGestureCaptureActive).toBe(true)
  })
})
