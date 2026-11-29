import { createStore, type StoreApi } from 'zustand/vanilla'
import type { PerformanceStatus } from './performanceDiagnosticsFormatting'
import type { PerformanceIncident } from './performanceIncidentRecorder'
import type {
  RendererDomSnapshot,
  RendererFrameSnapshot,
  RendererMemoryTrendSnapshot,
} from './rendererDiagnosticsSampling'

/**
 * What the renderer observed about itself. Runtime observation only: nothing here is persisted or
 * restored. The engine is the only writer; every other module reads through a read-only store.
 */
export interface RendererDiagnosticsState {
  dom: RendererDomSnapshot
  frames: RendererFrameSnapshot
  memoryTrend: RendererMemoryTrendSnapshot
  /** Derived by the engine from the three samples above and stored, so leaves select a string. */
  status: PerformanceStatus
  /** At most eight, newest first. */
  incidents: PerformanceIncident[]
}

export type WritableRendererDiagnosticsStore = StoreApi<RendererDiagnosticsState>

/** What components get: no `setState`, so a component cannot write the diagnostics. */
export type RendererDiagnosticsStore = Pick<
  WritableRendererDiagnosticsStore,
  'getState' | 'getInitialState' | 'subscribe'
>

export const EMPTY_DOM_SNAPSHOT: RendererDomSnapshot = {
  domNodeCount: 0,
  terminalNodeCount: 0,
  xtermInstanceCount: 0,
  terminalCanvasCount: 0,
  jsHeapUsedBytes: null,
  jsHeapTotalBytes: null,
}

export const EMPTY_FRAME_SNAPSHOT: RendererFrameSnapshot = {
  sampleCount: 0,
  frameP95Ms: null,
  frameMaxMs: null,
  longTaskCount: 0,
  longTaskTotalMs: 0,
}

export const EMPTY_MEMORY_TREND: RendererMemoryTrendSnapshot = {
  sampleCount: 0,
  durationMs: 0,
  baselineJsHeapUsedBytes: null,
  currentJsHeapUsedBytes: null,
  deltaJsHeapUsedBytes: null,
  deltaPercent: null,
  isGrowing: false,
}

export function createRendererDiagnosticsStore(): WritableRendererDiagnosticsStore {
  return createStore<RendererDiagnosticsState>(() => ({
    dom: EMPTY_DOM_SNAPSHOT,
    frames: EMPTY_FRAME_SNAPSHOT,
    memoryTrend: EMPTY_MEMORY_TREND,
    status: 'sampling',
    incidents: [],
  }))
}

export function toReadonlyStore(store: WritableRendererDiagnosticsStore): RendererDiagnosticsStore {
  return {
    getState: store.getState,
    getInitialState: store.getInitialState,
    subscribe: store.subscribe,
  }
}
