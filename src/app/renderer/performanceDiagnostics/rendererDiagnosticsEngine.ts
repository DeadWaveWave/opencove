import type { PerformanceDiagnosticsSnapshotResult } from '@shared/contracts/dto'
import { resolvePerformanceStatus } from './performanceDiagnosticsFormatting'
import {
  INCIDENT_COOLDOWN_MS,
  MAX_INCIDENTS,
  createPerformanceIncident,
  logIncident,
  resolvePerformanceIncidentTrigger,
} from './performanceIncidentRecorder'
import type {
  RendererDomSnapshot,
  RendererMemoryTrendSnapshot,
} from './rendererDiagnosticsSampling'
import {
  EMPTY_MEMORY_TREND,
  createRendererDiagnosticsStore,
  toReadonlyStore,
  type WritableRendererDiagnosticsStore,
} from './rendererDiagnosticsStore'

interface PerformanceWithMemory extends Performance {
  memory?: {
    usedJSHeapSize?: number
    totalJSHeapSize?: number
  }
}

const MEMORY_GROWTH_MIN_DURATION_MS = 20_000
const MEMORY_GROWTH_MIN_DELTA_BYTES = 64 * 1024 * 1024
const MEMORY_GROWTH_MIN_RATIO = 0.2
const MEMORY_TREND_RESET_AFTER_MS = 5 * 60_000

interface MemoryBaseline {
  value: number
  capturedAt: number
  sampleCount: number
}

export interface RendererDiagnosticsEngineOptions {
  /** The writable store. Only the engine holds it. */
  store: WritableRendererDiagnosticsStore
  domIntervalMs?: number
  publishIntervalMs?: number
  maxFrameSamples?: number
  now?: () => number
  readDom?: () => RendererDomSnapshot
}

export interface RendererDiagnosticsEngine {
  /** Refcounted: returns this consumer's `stop`. The last `stop` clears every timer and observer. */
  start: () => () => void
  stopAll: () => void
  /**
   * The long-task counters as the observer has them now, ahead of the last published frame
   * sample. A view that counts "since it opened" takes its baseline here, not from the store.
   */
  getLiveLongTasks: () => { count: number; totalMs: number }
}

function readRendererDom(): RendererDomSnapshot {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return {
      domNodeCount: 0,
      terminalNodeCount: 0,
      xtermInstanceCount: 0,
      terminalCanvasCount: 0,
      jsHeapUsedBytes: null,
      jsHeapTotalBytes: null,
    }
  }

  const memory = (window.performance as PerformanceWithMemory).memory
  return {
    domNodeCount: document.querySelectorAll('*').length,
    terminalNodeCount: document.querySelectorAll('.terminal-node').length,
    xtermInstanceCount: document.querySelectorAll('.xterm').length,
    terminalCanvasCount: document.querySelectorAll('.xterm-screen canvas').length,
    jsHeapUsedBytes:
      typeof memory?.usedJSHeapSize === 'number' ? Math.round(memory.usedJSHeapSize) : null,
    jsHeapTotalBytes:
      typeof memory?.totalJSHeapSize === 'number' ? Math.round(memory.totalJSHeapSize) : null,
  }
}

function percentile(values: number[], ratio: number): number | null {
  if (values.length === 0) {
    return null
  }
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1))
  return sorted[index] ?? null
}

/** The next trend and baseline for one DOM sample. Pure: the engine owns the baseline. */
function stepMemoryTrend(
  baseline: MemoryBaseline | null,
  current: number | null,
  now: number,
): { baseline: MemoryBaseline | null; trend: RendererMemoryTrendSnapshot } {
  if (current === null || !Number.isFinite(current)) {
    return { baseline: null, trend: EMPTY_MEMORY_TREND }
  }

  if (
    baseline === null ||
    current < baseline.value * 0.75 ||
    now - baseline.capturedAt > MEMORY_TREND_RESET_AFTER_MS
  ) {
    return {
      baseline: { value: current, capturedAt: now, sampleCount: 1 },
      trend: {
        sampleCount: 1,
        durationMs: 0,
        baselineJsHeapUsedBytes: current,
        currentJsHeapUsedBytes: current,
        deltaJsHeapUsedBytes: 0,
        deltaPercent: 0,
        isGrowing: false,
      },
    }
  }

  const sampleCount = baseline.sampleCount + 1
  const durationMs = now - baseline.capturedAt
  const deltaBytes = current - baseline.value
  const deltaPercent = baseline.value > 0 ? deltaBytes / baseline.value : null
  const isGrowing =
    durationMs >= MEMORY_GROWTH_MIN_DURATION_MS &&
    deltaBytes >= MEMORY_GROWTH_MIN_DELTA_BYTES &&
    (deltaPercent ?? 0) >= MEMORY_GROWTH_MIN_RATIO

  return {
    baseline: { ...baseline, sampleCount },
    trend: {
      sampleCount,
      durationMs,
      baselineJsHeapUsedBytes: baseline.value,
      currentJsHeapUsedBytes: current,
      deltaJsHeapUsedBytes: deltaBytes,
      deltaPercent,
      isGrowing,
    },
  }
}

/**
 * The renderer's samplers and the incident recorder, owned in one place and driven by timers, not
 * by React: a sample never causes a render in whoever started the engine. It is the only writer of
 * its store (the DOM and trend samples land in one `set`, as do the frames and status).
 */
export function createRendererDiagnosticsEngine({
  store,
  domIntervalMs = 1_000,
  publishIntervalMs = 1_000,
  maxFrameSamples = 240,
  now = () => performance.now(),
  readDom = readRendererDom,
}: RendererDiagnosticsEngineOptions): RendererDiagnosticsEngine {
  let consumers = 0
  let teardown: (() => void) | null = null
  let lastRecordedAtMs = 0
  let previousLongTask: { count: number; totalMs: number } | null = null
  const live = { count: 0, totalMs: 0 }
  let generation = 0

  const evaluateIncident = (): void => {
    const { status, frames, dom, memoryTrend } = store.getState()
    const previous = previousLongTask
    previousLongTask = { count: frames.longTaskCount, totalMs: frames.longTaskTotalMs }
    if (previous === null) {
      return
    }

    const nowMs = now()
    const trigger = resolvePerformanceIncidentTrigger({
      status,
      frames,
      memoryTrend,
      previousLongTaskCount: previous.count,
      previousLongTaskTotalMs: previous.totalMs,
      lastRecordedAtMs,
      nowMs,
      cooldownMs: INCIDENT_COOLDOWN_MS,
    })
    if (trigger === null) {
      return
    }

    lastRecordedAtMs = nowMs
    const incident = createPerformanceIncident({
      trigger,
      status,
      frames,
      dom,
      memoryTrend,
      previousLongTaskCount: previous.count,
      previousLongTaskTotalMs: previous.totalMs,
    })
    store.setState(state => ({ incidents: [incident, ...state.incidents].slice(0, MAX_INCIDENTS) }))
    logIncident('performance-incident', 'Renderer performance incident recorded.', incident)

    const incidentGeneration = generation
    const isCurrent = () => consumers > 0 && generation === incidentGeneration
    const patchIncident = (patch: Partial<typeof incident>) =>
      store.setState(state => ({
        incidents: state.incidents.map(item =>
          item.id === incident.id ? { ...item, ...patch } : item,
        ),
      }))
    void window.opencoveApi.performanceDiagnostics
      .getSnapshot()
      .then((snapshot: PerformanceDiagnosticsSnapshotResult) => {
        if (!isCurrent()) {
          return
        }
        patchIncident({ processSnapshot: snapshot })
        logIncident(
          'performance-incident-process-snapshot',
          'Process snapshot attached to renderer performance incident.',
          incident,
          snapshot,
        )
      })
      .catch((error: unknown) => {
        if (!isCurrent()) {
          return
        }
        patchIncident({
          processSnapshotError: error instanceof Error ? error.message : String(error),
        })
      })
  }

  const run = (): (() => void) => {
    let memoryBaseline: MemoryBaseline | null = null
    const frameDurations: number[] = []
    let lastFrameAt = now()
    let lastPublishAt = lastFrameAt
    let animationFrameId = 0
    let observer: PerformanceObserver | null = null

    const tickDom = () => {
      const dom = readDom()
      const stepped = stepMemoryTrend(memoryBaseline, dom.jsHeapUsedBytes, now())
      memoryBaseline = stepped.baseline
      store.setState(state => ({
        dom,
        memoryTrend: stepped.trend,
        status: resolvePerformanceStatus({
          frames: state.frames,
          dom,
          memoryTrend: stepped.trend,
        }),
      }))
      evaluateIncident()
    }

    const publishFrames = () => {
      const frames = {
        sampleCount: frameDurations.length,
        frameP95Ms: percentile(frameDurations, 0.95),
        frameMaxMs: frameDurations.length > 0 ? Math.max(...frameDurations) : null,
        longTaskCount: live.count,
        longTaskTotalMs: Math.round(live.totalMs),
      }
      store.setState(state => ({
        frames,
        status: resolvePerformanceStatus({
          frames,
          dom: state.dom,
          memoryTrend: state.memoryTrend,
        }),
      }))
      evaluateIncident()
    }

    const onFrame = (frameAt: number) => {
      const delta = frameAt - lastFrameAt
      lastFrameAt = frameAt
      if (delta > 0 && delta < 1_000) {
        frameDurations.push(delta)
        if (frameDurations.length > maxFrameSamples) {
          frameDurations.shift()
        }
      }
      if (frameAt - lastPublishAt >= publishIntervalMs) {
        lastPublishAt = frameAt
        publishFrames()
      }
      animationFrameId = window.requestAnimationFrame(onFrame)
    }

    if (typeof PerformanceObserver !== 'undefined') {
      try {
        observer = new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            live.count += 1
            live.totalMs += entry.duration
          }
        })
        observer.observe({ entryTypes: ['longtask'] })
      } catch {
        observer = null
      }
    }

    tickDom()
    const intervalId = window.setInterval(tickDom, domIntervalMs)
    animationFrameId = window.requestAnimationFrame(onFrame)

    return () => {
      window.clearInterval(intervalId)
      window.cancelAnimationFrame(animationFrameId)
      observer?.disconnect()
    }
  }

  const stopAll = (): void => {
    consumers = 0
    teardown?.()
    teardown = null
    // A restart starts clean, as a remount did: no samples, incidents, cooldown or baselines.
    generation += 1
    lastRecordedAtMs = 0
    previousLongTask = null
    live.count = 0
    live.totalMs = 0
    store.setState(store.getInitialState(), true)
  }

  return {
    start: () => {
      consumers += 1
      if (teardown === null) {
        teardown = run()
      }
      let stopped = false
      return () => {
        if (stopped) {
          return
        }
        stopped = true
        consumers = Math.max(0, consumers - 1)
        if (consumers === 0) {
          stopAll()
        }
      }
    },
    stopAll,
    getLiveLongTasks: () => ({ count: live.count, totalMs: live.totalMs }),
  }
}

const writableStore = createRendererDiagnosticsStore()

/** The app's samples, read-only: components never write them. */
export const rendererDiagnosticsStore = toReadonlyStore(writableStore)

export const rendererDiagnosticsEngine = createRendererDiagnosticsEngine({ store: writableStore })

// A hot-reloaded copy of this module builds its own engine; stop this one so its timers do not
// keep sampling beside it. Development only: `import.meta.hot` is undefined in a build.
import.meta.hot?.dispose(() => {
  rendererDiagnosticsEngine.stopAll()
})
