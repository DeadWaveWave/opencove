import type { TerminalNodeData } from '../types'

/**
 * The session of a window. While the Worker restores it, the window shows no session (`sessionId` is
 * empty), but the one from before may still run.
 */
export function resolvedRuntimeSessionId(
  data: Pick<TerminalNodeData, 'sessionId' | 'runtimeSessionBinding'>,
): string {
  return data.sessionId.trim() || (data.runtimeSessionBinding?.sessionId?.trim() ?? '')
}
