import type { PerformanceDiagnosticsSnapshotResult } from '@shared/contracts/dto'
import {
  getDisplayProcessSummary,
  sortProcessSummaryByMemory,
  summarizeProcessResources,
  type PerformanceStatus,
} from './performanceDiagnosticsFormatting'
import type {
  RendererDomSnapshot,
  RendererFrameSnapshot,
  RendererMemoryTrendSnapshot,
} from './rendererDiagnosticsSampling'

export type PerformanceIncidentTrigger = 'frameJank' | 'longTask' | 'memoryGrowth'

export interface PerformanceIncident {
  id: string
  capturedAt: string
  trigger: PerformanceIncidentTrigger
  status: PerformanceStatus
  frameP95Ms: number | null
  frameMaxMs: number | null
  longTaskCount: number
  longTaskTotalMs: number
  longTaskDeltaCount: number
  longTaskDeltaMs: number
  jsHeapUsedBytes: number | null
  jsHeapDeltaBytes: number | null
  domNodeCount: number
  terminalNodeCount: number
  xtermInstanceCount: number
  processSnapshot: PerformanceDiagnosticsSnapshotResult | null
  processSnapshotError: string | null
}

export interface PerformanceIncidentDecisionInput {
  status: PerformanceStatus
  frames: RendererFrameSnapshot
  memoryTrend: RendererMemoryTrendSnapshot
  previousLongTaskCount: number
  previousLongTaskTotalMs: number
  lastRecordedAtMs: number
  nowMs: number
  cooldownMs: number
}

export const MAX_INCIDENTS = 8
export const INCIDENT_COOLDOWN_MS = 15_000

function createIncidentId(capturedAt: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `performance-incident-${capturedAt}-${Math.random().toString(16).slice(2)}`
}

function roundMetric(value: number | null): number | null {
  return value === null || !Number.isFinite(value) ? null : Math.round(value * 10) / 10
}

export function resolvePerformanceIncidentTrigger({
  status,
  frames,
  memoryTrend,
  previousLongTaskCount,
  previousLongTaskTotalMs,
  lastRecordedAtMs,
  nowMs,
  cooldownMs,
}: PerformanceIncidentDecisionInput): PerformanceIncidentTrigger | null {
  if (nowMs - lastRecordedAtMs < cooldownMs) {
    return null
  }

  if (memoryTrend.isGrowing || status === 'memoryGrowth') {
    return 'memoryGrowth'
  }

  if (status === 'janky') {
    return 'frameJank'
  }

  const longTaskDeltaCount = Math.max(0, frames.longTaskCount - previousLongTaskCount)
  const longTaskDeltaMs = Math.max(0, frames.longTaskTotalMs - previousLongTaskTotalMs)
  if (longTaskDeltaCount > 0 && longTaskDeltaMs >= 50) {
    return 'longTask'
  }

  return null
}

function toLogDetails(
  incident: PerformanceIncident,
  snapshot?: PerformanceDiagnosticsSnapshotResult | null,
) {
  const rows = sortProcessSummaryByMemory(getDisplayProcessSummary(snapshot ?? null))
  const totals = summarizeProcessResources(snapshot ?? null)
  const topProcess = rows[0] ?? null

  return {
    trigger: incident.trigger,
    status: incident.status,
    frameP95Ms: incident.frameP95Ms,
    frameMaxMs: incident.frameMaxMs,
    longTaskDeltaCount: incident.longTaskDeltaCount,
    longTaskDeltaMs: incident.longTaskDeltaMs,
    jsHeapUsedBytes: incident.jsHeapUsedBytes,
    jsHeapDeltaBytes: incident.jsHeapDeltaBytes,
    domNodeCount: incident.domNodeCount,
    terminalNodeCount: incident.terminalNodeCount,
    xtermInstanceCount: incident.xtermInstanceCount,
    processTreeStatus: snapshot?.processTree.status ?? null,
    processCount: totals.processCount,
    processWorkingSetBytes: totals.workingSetBytes,
    processReservedBytes: totals.privateBytes,
    topProcessKind: topProcess?.kind ?? null,
    topProcessWorkingSetBytes: topProcess?.workingSetBytes ?? null,
  }
}

export function logIncident(
  event: string,
  message: string,
  incident: PerformanceIncident,
  snapshot?: PerformanceDiagnosticsSnapshotResult | null,
): void {
  window.opencoveApi.debug?.logRuntimeDiagnostics?.({
    source: 'renderer-performance-monitor',
    level: 'info',
    event,
    message,
    details: toLogDetails(incident, snapshot),
  })
}

export function createPerformanceIncident({
  trigger,
  status,
  frames,
  dom,
  memoryTrend,
  previousLongTaskCount,
  previousLongTaskTotalMs,
}: {
  trigger: PerformanceIncidentTrigger
  status: PerformanceStatus
  frames: RendererFrameSnapshot
  dom: RendererDomSnapshot
  memoryTrend: RendererMemoryTrendSnapshot
  previousLongTaskCount: number
  previousLongTaskTotalMs: number
}): PerformanceIncident {
  const capturedAt = new Date().toISOString()
  return {
    id: createIncidentId(capturedAt),
    capturedAt,
    trigger,
    status,
    frameP95Ms: roundMetric(frames.frameP95Ms),
    frameMaxMs: roundMetric(frames.frameMaxMs),
    longTaskCount: frames.longTaskCount,
    longTaskTotalMs: frames.longTaskTotalMs,
    longTaskDeltaCount: Math.max(0, frames.longTaskCount - previousLongTaskCount),
    longTaskDeltaMs: Math.max(0, frames.longTaskTotalMs - previousLongTaskTotalMs),
    jsHeapUsedBytes: dom.jsHeapUsedBytes,
    jsHeapDeltaBytes: memoryTrend.deltaJsHeapUsedBytes,
    domNodeCount: dom.domNodeCount,
    terminalNodeCount: dom.terminalNodeCount,
    xtermInstanceCount: dom.xtermInstanceCount,
    processSnapshot: null,
    processSnapshotError: null,
  }
}
