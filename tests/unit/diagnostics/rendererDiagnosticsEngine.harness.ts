import { vi } from 'vitest'
import type { PerformanceDiagnosticsSnapshotResult } from '../../../src/shared/contracts/dto'
import {
  createRendererDiagnosticsEngine,
  type RendererDiagnosticsEngineOptions,
} from '../../../src/app/renderer/performanceDiagnostics/rendererDiagnosticsEngine'
import { createRendererDiagnosticsStore } from '../../../src/app/renderer/performanceDiagnostics/rendererDiagnosticsStore'
import type { RendererDomSnapshot } from '../../../src/app/renderer/performanceDiagnostics/rendererDiagnosticsSampling'

export const MIB = 1024 * 1024

export const processSnapshotFixture: PerformanceDiagnosticsSnapshotResult = {
  capturedAt: '2026-05-08T00:00:00.000Z',
  platform: 'win32',
  arch: 'x64',
  mainPid: 100,
  processTree: { status: 'available', rootPid: 100, sampledProcessCount: 1, message: null },
  processes: [],
  processSummary: [
    {
      kind: 'opencove-renderer',
      scope: 'opencove',
      count: 1,
      workingSetBytes: 24 * MIB,
      privateBytes: 20 * MIB,
      threadCount: 12,
    },
  ],
  electronMetrics: [],
  notes: [],
}

export class FakePerformanceObserver {
  static instances: FakePerformanceObserver[] = []
  observeCalls = 0
  disconnectCalls = 0

  constructor(private readonly callback: (list: { getEntries: () => unknown[] }) => void) {
    FakePerformanceObserver.instances.push(this)
  }

  observe(): void {
    this.observeCalls += 1
  }

  disconnect(): void {
    this.disconnectCalls += 1
  }

  emit(...durations: number[]): void {
    this.callback({ getEntries: () => durations.map(duration => ({ duration })) })
  }

  static get connected(): number {
    return FakePerformanceObserver.instances.filter(
      observer => observer.observeCalls > observer.disconnectCalls,
    ).length
  }
}

/** Fake setInterval, a manual requestAnimationFrame queue, a manual clock and a fake observer. */
export function installDiagnosticsEnvironment(startAt = 20_000) {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  FakePerformanceObserver.instances = []
  vi.stubGlobal('PerformanceObserver', FakePerformanceObserver)
  const frames = new Map<number, FrameRequestCallback>()
  let nextFrameId = 1
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(nextFrameId, callback)
    return nextFrameId++
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames.delete(id)
  })
  const clock = { now: startAt }
  // The app's singleton engine reads `performance.now()`; make it the manual clock.
  const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => clock.now)

  /**
   * Advances the clock in `frameMs` steps; every step fires due timers and one animation frame.
   * `wrap` runs each step (pass React's `act` so every step is its own commit, not one batch).
   */
  const advance = (
    ms: number,
    frameMs = 12,
    wrap: (step: () => void) => void = run => run(),
  ): void => {
    let remaining = ms
    while (remaining > 0) {
      const step = Math.min(frameMs, remaining)
      remaining -= step
      wrap(() => {
        clock.now += step
        vi.advanceTimersByTime(step)
        const due = [...frames.values()]
        frames.clear()
        for (const callback of due) {
          callback(clock.now)
        }
      })
    }
  }

  return {
    clock,
    advance,
    pendingFrames: () => frames.size,
    dispose: () => {
      nowSpy.mockRestore()
      vi.useRealTimers()
      vi.unstubAllGlobals()
      FakePerformanceObserver.instances = []
    },
  }
}

export function installRuntimeApi(
  getSnapshot: () => Promise<PerformanceDiagnosticsSnapshotResult>,
) {
  const logRuntimeDiagnostics = vi.fn()
  ;(window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi = {
    performanceDiagnostics: { getSnapshot },
    debug: { logTerminalDiagnostics: vi.fn(), logRuntimeDiagnostics },
  } as unknown as Window['opencoveApi']
  return { logRuntimeDiagnostics }
}

export function domFixture(overrides: Partial<RendererDomSnapshot> = {}): RendererDomSnapshot {
  return {
    domNodeCount: 120,
    terminalNodeCount: 4,
    xtermInstanceCount: 4,
    terminalCanvasCount: 4,
    jsHeapUsedBytes: 128 * MIB,
    jsHeapTotalBytes: 256 * MIB,
    ...overrides,
  }
}

export function createEngineHarness(
  options: Partial<RendererDiagnosticsEngineOptions> & { readDom?: () => RendererDomSnapshot } = {},
) {
  const environment = installDiagnosticsEnvironment()
  const store = createRendererDiagnosticsStore()
  const engine = createRendererDiagnosticsEngine({
    store,
    now: () => environment.clock.now,
    readDom: () => domFixture(),
    ...options,
  })
  return { ...environment, store, engine }
}
