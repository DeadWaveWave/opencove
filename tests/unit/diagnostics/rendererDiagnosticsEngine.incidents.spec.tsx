import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PerformanceDiagnosticsSnapshotResult } from '../../../src/shared/contracts/dto'
import {
  FakePerformanceObserver,
  MIB,
  createEngineHarness,
  domFixture,
  installRuntimeApi,
  processSnapshotFixture,
} from './rendererDiagnosticsEngine.harness'

let harness: ReturnType<typeof createEngineHarness> | null = null

afterEach(() => {
  harness?.dispose()
  harness = null
  delete (window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi
})

function setup(
  getSnapshot: () => Promise<PerformanceDiagnosticsSnapshotResult> = vi.fn(
    async () => processSnapshotFixture,
  ),
  options: Parameters<typeof createEngineHarness>[0] = {},
) {
  const api = installRuntimeApi(getSnapshot)
  harness = createEngineHarness(options)
  return { ...harness, ...api, getSnapshot }
}

/** One 140 ms frame, then enough calm frames for the next publish. */
function injectJank(advance: (ms: number, frameMs?: number) => void) {
  advance(140, 140)
  advance(1_100)
}

async function flushPromises() {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve()
  }
}

describe('renderer diagnostics engine incident recorder', () => {
  it('records one frame-jank incident, attaches the process snapshot once and logs both events', async () => {
    const getSnapshot = vi.fn(async () => processSnapshotFixture)
    const { engine, store, advance, logRuntimeDiagnostics } = setup(getSnapshot, {
      readDom: () => domFixture({ domNodeCount: 321, terminalNodeCount: 7, xtermInstanceCount: 5 }),
    })
    engine.start()
    advance(2_000)
    expect(store.getState().incidents).toHaveLength(0)

    injectJank(advance)
    await flushPromises()

    const state = store.getState()
    expect(state.status).toBe('janky')
    expect(state.incidents).toHaveLength(1)
    const incident = state.incidents[0]!
    expect(incident).toMatchObject({
      trigger: 'frameJank',
      status: 'janky',
      frameMaxMs: 140,
      frameP95Ms: Math.round((state.frames.frameP95Ms ?? 0) * 10) / 10,
      longTaskCount: 0,
      longTaskTotalMs: 0,
      longTaskDeltaCount: 0,
      longTaskDeltaMs: 0,
      jsHeapUsedBytes: 128 * MIB,
      jsHeapDeltaBytes: 0,
      domNodeCount: 321,
      terminalNodeCount: 7,
      xtermInstanceCount: 5,
      processSnapshot: processSnapshotFixture,
      processSnapshotError: null,
    })
    expect(getSnapshot).toHaveBeenCalledTimes(1)

    expect(logRuntimeDiagnostics).toHaveBeenCalledTimes(2)
    expect(logRuntimeDiagnostics.mock.calls[0]?.[0]).toEqual({
      source: 'renderer-performance-monitor',
      level: 'info',
      event: 'performance-incident',
      message: 'Renderer performance incident recorded.',
      details: {
        trigger: 'frameJank',
        status: 'janky',
        frameP95Ms: incident.frameP95Ms,
        frameMaxMs: 140,
        longTaskDeltaCount: 0,
        longTaskDeltaMs: 0,
        jsHeapUsedBytes: 128 * MIB,
        jsHeapDeltaBytes: 0,
        domNodeCount: 321,
        terminalNodeCount: 7,
        xtermInstanceCount: 5,
        processTreeStatus: null,
        processCount: 0,
        processWorkingSetBytes: 0,
        processReservedBytes: 0,
        topProcessKind: null,
        topProcessWorkingSetBytes: null,
      },
    })
    const second = logRuntimeDiagnostics.mock.calls[1]?.[0]
    expect(second).toMatchObject({
      source: 'renderer-performance-monitor',
      level: 'info',
      event: 'performance-incident-process-snapshot',
      message: 'Process snapshot attached to renderer performance incident.',
      details: {
        trigger: 'frameJank',
        processTreeStatus: 'available',
        processCount: 1,
        topProcessKind: 'opencove-renderer',
        topProcessWorkingSetBytes: 24 * MIB,
      },
    })
  })

  it('sets processSnapshotError when the process snapshot fails, and logs only the first event', async () => {
    const { engine, store, advance, logRuntimeDiagnostics } = setup(async () => {
      throw new Error('collector offline')
    })
    engine.start()
    advance(2_000)
    injectJank(advance)
    await flushPromises()

    const incident = store.getState().incidents[0]!
    expect(incident.processSnapshot).toBeNull()
    expect(incident.processSnapshotError).toBe('collector offline')
    expect(logRuntimeDiagnostics).toHaveBeenCalledTimes(1)
    expect(logRuntimeDiagnostics.mock.calls[0]?.[0]).toMatchObject({
      event: 'performance-incident',
    })
  })

  it('suppresses a second incident inside the 15 s cooldown and allows one after it', async () => {
    const { engine, store, advance } = setup()
    engine.start()
    advance(2_000)
    injectJank(advance)
    await flushPromises()
    expect(store.getState().incidents).toHaveLength(1)

    injectJank(advance)
    expect(store.getState().incidents).toHaveLength(1)

    advance(15_000)
    injectJank(advance)
    await flushPromises()
    expect(store.getState().incidents).toHaveLength(2)
  })

  it('never records on the first evaluation, which only takes the long-task baseline', () => {
    const created = setup()
    created.store.setState({
      status: 'janky',
      frames: {
        sampleCount: 120,
        frameP95Ms: 40,
        frameMaxMs: 140,
        longTaskCount: 0,
        longTaskTotalMs: 0,
      },
    })
    created.engine.start()

    expect(created.store.getState().incidents).toHaveLength(0)
    expect(created.getSnapshot).not.toHaveBeenCalled()
  })

  it('keeps only the newest eight incidents, newest first', async () => {
    const { engine, store, advance } = setup()
    engine.start()
    advance(2_000)
    const capturedAt: string[] = []
    for (let index = 0; index < 9; index += 1) {
      vi.setSystemTime(new Date(Date.UTC(2026, 4, 8, 0, 0, index)))
      injectJank(advance)
      await flushPromises()
      capturedAt.push(store.getState().incidents[0]!.capturedAt)
      advance(16_000)
    }

    const incidents = store.getState().incidents
    expect(incidents).toHaveLength(8)
    expect(incidents.map(item => item.capturedAt)).toEqual(capturedAt.slice(1).reverse())
  })

  it('counts long tasks that arrive during the cooldown against the baseline of the last evaluation', async () => {
    const { engine, store, advance } = setup()
    engine.start()
    const observer = FakePerformanceObserver.instances[0]!
    advance(2_000)
    injectJank(advance)
    await flushPromises()
    expect(store.getState().incidents).toHaveLength(1)

    observer.emit(100, 100)
    advance(2_000)
    advance(15_000)
    observer.emit(60)
    advance(1_100)
    await flushPromises()

    const incidents = store.getState().incidents
    expect(incidents).toHaveLength(2)
    expect(incidents[0]).toMatchObject({
      trigger: 'longTask',
      longTaskCount: 3,
      longTaskTotalMs: 260,
      longTaskDeltaCount: 1,
      longTaskDeltaMs: 60,
    })
  })

  it('records a memory-growth incident from the tick that grew, with that tick values', async () => {
    let heap = 100 * MIB
    const { engine, store, clock } = setup(undefined, {
      readDom: () => domFixture({ jsHeapUsedBytes: heap }),
    })
    engine.start()
    heap = 300 * MIB
    clock.now += 21_000
    vi.advanceTimersByTime(1_000)
    await flushPromises()

    const state = store.getState()
    expect(state.memoryTrend.isGrowing).toBe(true)
    expect(state.status).toBe('memoryGrowth')
    expect(state.incidents).toHaveLength(1)
    expect(state.incidents[0]).toMatchObject({
      trigger: 'memoryGrowth',
      status: 'memoryGrowth',
      jsHeapUsedBytes: 300 * MIB,
      jsHeapDeltaBytes: 200 * MIB,
    })
  })

  it('writes nothing and logs nothing when the process snapshot resolves after the last stop', async () => {
    let resolveSnapshot: (value: PerformanceDiagnosticsSnapshotResult) => void = () => undefined
    const getSnapshot = vi.fn(
      () =>
        new Promise<PerformanceDiagnosticsSnapshotResult>(resolve => {
          resolveSnapshot = resolve
        }),
    )
    const { engine, store, advance, logRuntimeDiagnostics } = setup(getSnapshot)
    const stop = engine.start()
    advance(2_000)
    injectJank(advance)
    expect(store.getState().incidents).toHaveLength(1)

    stop()
    const before = store.getState()
    resolveSnapshot(processSnapshotFixture)
    await flushPromises()

    expect(store.getState()).toBe(before)
    expect(store.getState().incidents[0]?.processSnapshot).toBeNull()
    expect(logRuntimeDiagnostics).toHaveBeenCalledTimes(1)
  })
})
