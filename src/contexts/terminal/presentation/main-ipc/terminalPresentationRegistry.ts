import type { ResizeTerminalInput } from '../../../../shared/contracts/dto'
import type {
  CreateTerminalPresentationMirror,
  TerminalPresentationMirror,
} from '../../application/ports/TerminalHostPorts'

export type PtyDataReplayChunk = {
  seq: number
  data: string
}

export function normalizePositiveTerminalGeometryRevision(
  value: number | null | undefined,
): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null
  }
  return Math.floor(value)
}

export function getOrCreateTerminalPresentationSession(
  sessions: Map<string, TerminalPresentationMirror>,
  sessionId: string,
  createMirror: CreateTerminalPresentationMirror,
): TerminalPresentationMirror {
  const existing = sessions.get(sessionId)
  if (existing) {
    return existing
  }
  const created = createMirror({ sessionId })
  sessions.set(sessionId, created)
  return created
}

export function resolveTerminalPresentationGeometryInput(input: ResizeTerminalInput): {
  cols: number
  rows: number
  baseGeometryRevision?: number | null
} {
  return {
    cols: input.cols,
    rows: input.rows,
    ...(input.baseGeometryRevision !== undefined
      ? { baseGeometryRevision: input.baseGeometryRevision }
      : {}),
  }
}
