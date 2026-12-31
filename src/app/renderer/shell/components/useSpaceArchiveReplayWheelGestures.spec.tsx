import { renderHook } from '@testing-library/react'
import type { ReactFlowInstance, Viewport } from '@xyflow/react'
import { describe, expect, it, vi } from 'vitest'
import type { SpaceArchiveReplayNode } from './SpaceArchiveReplayNodes'
import { useSpaceArchiveReplayWheelGestures } from './useSpaceArchiveReplayWheelGestures'

// The replay window has its own React Flow instance and its own camera copy. The pan arithmetic is
// the canvas's (`resolveWheelPanViewport`), so a wheel moves both by the same distance on screen.
function mountReplay(viewport: Viewport) {
  const canvas = document.createElement('div')
  const viewportRef = { current: viewport }
  const setViewport = vi.fn(async () => true)
  const { result } = renderHook(() =>
    useSpaceArchiveReplayWheelGestures({
      canvasInputModeSetting: 'trackpad',
      canvasWheelBehaviorSetting: 'pan',
      canvasWheelZoomModifierSetting: 'primary',
      canvasRef: { current: canvas },
      reactFlowInstanceRef: {
        current: { setViewport } as unknown as ReactFlowInstance<SpaceArchiveReplayNode>,
      },
      viewportRef,
    }),
  )

  return {
    viewportRef,
    setViewport,
    // A plain object: happy-dom's WheelEvent has no modifier keys and no pointer position.
    wheel: (overrides: Partial<WheelEvent>) => {
      const preventDefault = vi.fn()
      result.current.handleWheelCapture({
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
        target: canvas,
        preventDefault,
        stopPropagation: vi.fn(),
        ...overrides,
      } as unknown as WheelEvent)
      return { preventDefault }
    },
  }
}

describe('Space archive replay: the wheel', () => {
  it.each([0.1, 0.5, 1, 2])('pans the same distance on screen at zoom %s (#988)', zoom => {
    const replay = mountReplay({ x: 30, y: -20, zoom })

    const event = replay.wheel({ deltaX: 240, deltaY: 80 })

    const panned = { x: 30 - 120, y: -20 - 40, zoom }
    expect(replay.setViewport).toHaveBeenCalledExactlyOnceWith(panned, { duration: 0 })
    expect(replay.viewportRef.current).toEqual(panned)
    expect(event.preventDefault).toHaveBeenCalledOnce()
  })

  it('zooms about the pointer', () => {
    const replay = mountReplay({ x: 30, y: -20, zoom: 0.5 })

    replay.wheel({ deltaY: -120, ctrlKey: true, clientX: 100, clientY: 50 })

    const next = replay.viewportRef.current
    expect(next.zoom).toBeGreaterThan(0.5)
    // The flow point under the pointer before the zoom stays under it after.
    expect((100 - next.x) / next.zoom).toBeCloseTo((100 - 30) / 0.5, 6)
    expect((50 - next.y) / next.zoom).toBeCloseTo((50 + 20) / 0.5, 6)
  })
})
