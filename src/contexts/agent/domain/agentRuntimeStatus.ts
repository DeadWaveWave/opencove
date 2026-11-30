import type { AgentRuntimeStatus } from './types'

export function resolveInitialAgentRuntimeStatus(
  prompt: string | null | undefined,
): AgentRuntimeStatus {
  return typeof prompt === 'string' && prompt.trim().length > 0 ? 'running' : 'standby'
}

export type AgentSessionExit = { sessionId: string; exitCode: number; endedAt: string }
export type AgentSessionExitPlan = {
  status: 'exited' | 'failed'
  endedAt: string
  exitCode: number
}

/**
 * The only definition of what a PTY exit does to an agent node (invariant I1).
 *
 * The exit applies to the node that still holds the exited session, and never to a node already
 * past its run (`exited`, `failed`) or whose conversation recovery abandoned (`stopped`). An empty
 * session id never matches, so unbound nodes cannot absorb an unrelated exit.
 */
export function planAgentSessionExit(
  node: { kind: string; sessionId?: string | null; status?: string | null },
  exit: AgentSessionExit,
): AgentSessionExitPlan | null {
  if (node.kind !== 'agent' || exit.sessionId === '' || node.sessionId !== exit.sessionId) {
    return null
  }
  if (node.status === 'exited' || node.status === 'failed' || node.status === 'stopped') {
    return null
  }
  return {
    status: exit.exitCode === 0 ? 'exited' : 'failed',
    endedAt: exit.endedAt,
    exitCode: exit.exitCode,
  }
}

/**
 * True when `node` carries the recorded end of the session `heldSessionId` that a reader still
 * holds: an agent bound to that very session whose exit the Worker already wrote.
 */
export function hasRecordedAgentExit(
  node: {
    kind: string
    sessionId?: string | null
    status?: string | null
    endedAt?: string | null
  },
  heldSessionId: string,
): boolean {
  if (node.kind !== 'agent' || heldSessionId === '' || node.sessionId !== heldSessionId) {
    return false
  }
  return (node.status === 'exited' || node.status === 'failed') && typeof node.endedAt === 'string'
}
