import { isAgentProviderId } from '../contracts/dto/agent'
import {
  isRecordedAgentProviderId,
  type RecordedAgentProviderId,
} from '../contracts/recordedAgentProvider'
import type {
  PersistedAgentRuntimeStatus,
  PersistedExecutionDirectoryMode,
  PersistedNodeFrame,
  PersistedSpaceRect,
  PersistedTaskRuntimeStatus,
  PersistedViewport,
} from '../contracts/persistedAppState'
import type {
  AgentLaunchMode,
  AgentProviderId,
  TaskPriority,
  TerminalRuntimeKind,
} from '../contracts/dto'
import {
  isAgentRuntimeStatus,
  isExecutionDirectoryMode,
  isFiniteNumber,
  isLaunchMode,
  isNodeFrameOrNull,
  isPositiveFiniteNumber,
  isRecord,
  isRectOrNull,
  isTaskPriority,
  isTaskRuntimeStatus,
  isTerminalRuntimeKind,
} from './persistedStateValidationPrimitives'

/**
 * The normal form of each durable field. Storage, the three-way merge and renderer hydration all
 * read a field through this module: two rules for one field would give one document two contents.
 */
export const MAX_PERSISTED_SCROLLBACK_CHARS = 400_000

/** Text that identifies or locates something: surrounding blanks are not part of it, none is null. */
export function normalizeOptionalString(value: unknown): string | null {
  return (typeof value === 'string' && value.trim()) || null
}

/** A folder name may start or end with a space, so a directory is kept as written. */
export function normalizeDirectory(value: unknown): string | null {
  return normalizeOptionalString(value) === null ? null : (value as string)
}

/** Text a person or an agent wrote is kept as it is. */
export function normalizeText(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** Non-blank entries, trimmed and unique, in their first order. */
export function normalizeStringList(value: unknown, limit?: number): string[] {
  if (!Array.isArray(value)) {
    return []
  }
  const entries = value.map(normalizeOptionalString).filter(entry => entry !== null)
  return [...new Set(entries)].slice(0, limit)
}

/** Unusable entries are left out before the limit counts. */
export function normalizeRecordList<T>(
  value: unknown,
  normalize: (item: Record<string, unknown>) => T | null,
  limit?: number,
): T[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value
    .flatMap(item => {
      const record = isRecord(item) ? normalize(item) : null
      return record === null ? [] : [record]
    })
    .slice(0, limit)
}

export function normalizeOptionalNumber(value: unknown): number | null {
  return isFiniteNumber(value) ? value : null
}

/** A position in an order; anything that is not one means "no explicit order". */
export function normalizeOptionalSortOrder(value: unknown): number | undefined {
  return isFiniteNumber(value) && value >= 0 ? Math.floor(value) : undefined
}

export function normalizeProvider(value: unknown): AgentProviderId | null {
  return isAgentProviderId(value) ? value : null
}

/** For a record of a past run, which keeps the name of an agent OpenCove no longer has. */
export function normalizeRecordedProvider(value: unknown): RecordedAgentProviderId | null {
  return isRecordedAgentProviderId(value) ? value : null
}

export function normalizeAgentStatus(value: unknown): PersistedAgentRuntimeStatus | null {
  return isAgentRuntimeStatus(value) ? value : null
}

export function normalizeTaskStatus(value: unknown): PersistedTaskRuntimeStatus {
  return isTaskRuntimeStatus(value) ? value : 'todo'
}

export function normalizeTaskPriority(value: unknown): TaskPriority {
  return isTaskPriority(value) ? value : 'medium'
}

export function normalizeLaunchMode(value: unknown): AgentLaunchMode {
  return isLaunchMode(value) ? value : 'new'
}

export function normalizeDirectoryMode(value: unknown): PersistedExecutionDirectoryMode {
  return isExecutionDirectoryMode(value) ? value : 'workspace'
}

export function normalizeTerminalRuntimeKind(value: unknown): TerminalRuntimeKind | null {
  return isTerminalRuntimeKind(value) ? value : null
}

export function normalizeScrollback(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0
    ? value.slice(-MAX_PERSISTED_SCROLLBACK_CHARS)
    : null
}

export type NormalizedTerminalGeometry = { cols: number; rows: number }

export function normalizeTerminalGeometry(value: unknown): NormalizedTerminalGeometry | null {
  if (!isRecord(value) || !isFiniteNumber(value.cols) || !isFiniteNumber(value.rows)) {
    return null
  }
  const cols = Math.min(1_000, Math.floor(value.cols))
  const rows = Math.min(1_000, Math.floor(value.rows))
  return cols > 0 && rows > 0 ? { cols, rows } : null
}

export function normalizeViewport(value: unknown): PersistedViewport {
  const viewport = isRecord(value) ? value : {}
  return {
    x: isFiniteNumber(viewport.x) ? viewport.x : 0,
    y: isFiniteNumber(viewport.y) ? viewport.y : 0,
    zoom: isPositiveFiniteNumber(viewport.zoom) ? viewport.zoom : 1,
  }
}

/** A frame without an area is no frame. */
export function normalizeRect(value: unknown): PersistedSpaceRect | null {
  if (!isRectOrNull(value) || value === null || value.width <= 0 || value.height <= 0) {
    return null
  }
  return { x: value.x, y: value.y, width: value.width, height: value.height }
}

export function normalizeNodeFrame(value: unknown): PersistedNodeFrame | null {
  if (!isNodeFrameOrNull(value) || value === null) {
    return null
  }
  return {
    position: { x: value.position.x, y: value.position.y },
    size: { width: value.size.width, height: value.size.height },
  }
}

export function normalizeEnvironmentVariables(value: unknown): Record<string, string> {
  if (!isRecord(value)) {
    return {}
  }
  const entries = Object.entries(value)
    .map(([key, item]) => [key.trim(), item] as const)
    .filter((entry): entry is [string, string] => entry[0] !== '' && typeof entry[1] === 'string')
  return Object.fromEntries(entries.slice(0, 100))
}
