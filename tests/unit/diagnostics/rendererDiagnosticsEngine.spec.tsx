import React, { useEffect } from 'react'
import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  FakePerformanceObserver,
  MIB,
  createEngineHarness,
  domFixture,
  installRuntimeApi,
  processSnapshotFixture,
} from './rendererDiagnosticsEngine.harness'

let harness: ReturnType<typeof createEngineHarness> | null = null

function setup(options: Parameters<typeof createEngineHarness>[0] = {}) {
  // A long task or memory growth in these tests records an incident, which logs and asks main.
  installRuntimeApi(async () => processSnapshotFixture)
  harness = createEngineHarness(options)
  return harness
}

afterEach(() => {
  harness?.dispose()
  harness = null
  delete (window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi
})

describe('renderer diagnostics engine lifecycle', () => {
  it('runs one interval, one frame loop and one observer under StrictMode, and none after unmount', () => {
    const { engine, pendingFrames } = setup()
    function Consumer(): null {
      useEffect(() => engine.start(), [])
      return null
    }

    const view = render(
      <React.StrictMode>
        <Consumer />
      </React.StrictMode>,
    )

    expect(vi.getTimerCount()).toBe(1)
    expect(pendingFrames()).toBe(1)
    expect(FakePerformanceObserver.connected).toBe(1)

    view.unmount()

    expect(vi.getTimerCount()).toBe(0)
    expect(pendingFrames()).toBe(0)
    expect(FakePerformanceObserver.connected).toBe(0)
    expect(FakePerformanceObserver.instances.every(item => item.disconnectCalls === 1)).toBe(true)
  })

  it('refcounts concurrent consumers: the last stop clears everything, an extra stop is harmless', () => {
    const { engine, pendingFrames } = setup()

    const stopFirst = engine.start()
    const stopSecond = engine.start()
    expect(vi.getTimerCount()).toBe(1)
    expect(pendingFrames()).toBe(1)
    expect(FakePerformanceObserver.instances).toHaveLength(1)

    stopFirst()
    stopFirst()
    expect(vi.getTimerCount()).toBe(1)
    expect(pendingFrames()).toBe(1)
    expect(FakePerformanceObserver.connected).toBe(1)

    stopSecond()
    expect(vi.getTimerCount()).toBe(0)
    expect(pendingFrames()).toBe(0)
    expect(FakePerformanceObserver.connected).toBe(0)
  })

  it('cancels the pending animation frame and disconnects the observer on the last stop', () => {
    const { engine, advance } = setup()
    const cancel = vi.spyOn(window, 'cancelAnimationFrame')

    const stop = engine.start()
    advance(100)
    stop()

    expect(cancel).toHaveBeenCalledTimes(1)
    expect(FakePerformanceObserver.instances[0]?.disconnectCalls).toBe(1)
  })

  it('starts again after a full stop, and stopAll tears down every consumer', () => {
    const { engine, pendingFrames } = setup()

    engine.start()()
    expect(vi.getTimerCount()).toBe(0)

    engine.start()
    engine.start()
    expect(vi.getTimerCount()).toBe(1)
    expect(pendingFrames()).toBe(1)

    engine.stopAll()
    expect(vi.getTimerCount()).toBe(0)
    expect(pendingFrames()).toBe(0)
    expect(FakePerformanceObserver.connected).toBe(0)
  })

  it('publishes the DOM sample at start and once per interval, and nothing after the last stop', () => {
    const readDom = vi.fn(() => domFixture())
    const { engine, store, advance } = setup({ readDom })

    const stop = engine.start()
    expect(readDom).toHaveBeenCalledTimes(1)
    expect(store.getState().dom).toEqual(domFixture())

    advance(3_000)
    expect(readDom).toHaveBeenCalledTimes(4)

    stop()
    const before = store.getState()
    advance(5_000)
    expect(readDom).toHaveBeenCalledTimes(4)
    expect(store.getState()).toBe(before)
  })
})

describe('renderer diagnostics frame sampler', () => {
  it('publishes the frame ring and the long-task counters once per publish interval', () => {
    const { engine, store, advance } = setup()
    engine.start()
    const observer = FakePerformanceObserver.instances[0]!

    advance(900)
    expect(store.getState().frames.sampleCount).toBe(0)

    observer.emit(80, 30.4)
    advance(200)
    const frames = store.getState().frames
    expect(frames.sampleCount).toBeGreaterThanOrEqual(30)
    expect(frames.frameP95Ms).toBe(12)
    expect(frames.frameMaxMs).toBe(12)
    expect(frames.longTaskCount).toBe(2)
    expect(frames.longTaskTotalMs).toBe(110)
    expect(store.getState().status).toBe('normal')
  })

  it('keeps a rolling window of 240 frames and ignores gaps of one second or more', () => {
    const { engine, store, advance } = setup()
    engine.start()

    advance(6_000)
    expect(store.getState().frames.sampleCount).toBe(240)

    advance(1_500, 1_500)
    advance(1_100, 12)
    expect(store.getState().frames.frameMaxMs).toBe(12)
  })
})

describe('renderer diagnostics memory trend', () => {
  function trendHarness() {
    let heap: number | null = 100 * MIB
    const created = setup({ readDom: () => domFixture({ jsHeapUsedBytes: heap }) })
    /** One interval tick that sees `elapsedMs` of clock since the previous one. */
    const tick = (nextHeap: number | null, elapsedMs = 1_000) => {
      heap = nextHeap
      created.clock.now += elapsedMs
      vi.advanceTimersByTime(1_000)
      return created.store.getState().memoryTrend
    }
    return { ...created, tick }
  }

  it('baselines on the first sample and reports a growing delta', () => {
    const { engine, store, tick } = trendHarness()
    engine.start()
    expect(store.getState().memoryTrend).toMatchObject({
      sampleCount: 1,
      durationMs: 0,
      baselineJsHeapUsedBytes: 100 * MIB,
      deltaJsHeapUsedBytes: 0,
      deltaPercent: 0,
      isGrowing: false,
    })

    expect(tick(110 * MIB)).toMatchObject({
      sampleCount: 2,
      durationMs: 1_000,
      deltaJsHeapUsedBytes: 10 * MIB,
      deltaPercent: 0.1,
    })
    expect(tick(120 * MIB).sampleCount).toBe(3)
  })

  it('resets to the empty trend when the heap is unavailable, then baselines again', () => {
    const { engine, tick } = trendHarness()
    engine.start()
    tick(110 * MIB)

    expect(tick(null)).toMatchObject({
      sampleCount: 0,
      baselineJsHeapUsedBytes: null,
      deltaJsHeapUsedBytes: null,
      isGrowing: false,
    })
    expect(tick(50 * MIB)).toMatchObject({ sampleCount: 1, baselineJsHeapUsedBytes: 50 * MIB })
  })

  it('re-baselines when the heap drops below 75 percent of the baseline', () => {
    const { engine, tick } = trendHarness()
    engine.start()
    tick(110 * MIB)

    expect(tick(76 * MIB)).toMatchObject({ sampleCount: 3 })
    expect(tick(74 * MIB)).toMatchObject({
      sampleCount: 1,
      baselineJsHeapUsedBytes: 74 * MIB,
      durationMs: 0,
    })
  })

  it('re-baselines after five minutes', () => {
    const { engine, tick } = trendHarness()
    engine.start()

    expect(tick(100 * MIB, 5 * 60_000)).toMatchObject({ sampleCount: 2 })
    expect(tick(100 * MIB, 1_000)).toMatchObject({ sampleCount: 1, durationMs: 0 })
  })

  it('flags growth only past 20 s, 64 MiB and 20 percent together', () => {
    const early = trendHarness()
    early.engine.start()
    expect(early.tick(400 * MIB, 19_000).isGrowing).toBe(false)
    expect(early.tick(400 * MIB, 1_000).isGrowing).toBe(true)
    early.dispose()

    const small = trendHarness()
    small.engine.start()
    expect(small.tick(100 * MIB + 64 * MIB - 1, 20_000).isGrowing).toBe(false)
    expect(small.tick(100 * MIB + 64 * MIB, 1_000).isGrowing).toBe(true)
    small.dispose()
  })

  it('does not flag 64 MiB of growth that is under 20 percent of the baseline', () => {
    let heap = 400 * MIB
    const { engine, store, clock } = setup({ readDom: () => domFixture({ jsHeapUsedBytes: heap }) })
    engine.start()
    heap = 400 * MIB + 79 * MIB
    clock.now += 21_000
    vi.advanceTimersByTime(1_000)
    expect(store.getState().memoryTrend.deltaJsHeapUsedBytes).toBe(79 * MIB)
    expect(store.getState().memoryTrend.isGrowing).toBe(false)
  })
})
