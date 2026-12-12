import type { PersistedWorkspaceNodeKind } from '../../../../shared/contracts/persistedAppState'
import type { NodeControlNode, NodeControlTerminalRunObserver } from './nodeControlState'

const LIVE_AGENT_STATUSES = new Set(['running', 'standby', 'waiting', 'restoring'])

/** Which canvas windows own a session, and how their saved record says it is running. */
const SESSION_OWNER: Record<PersistedWorkspaceNodeKind, 'agent' | 'terminal' | null> = {
  agent: 'agent',
  terminal: 'terminal',
  task: null,
  note: null,
  role: null,
  image: null,
  document: null,
  folder: null,
  website: null,
  plugin: null,
}

function sessionOwner(kind: string): 'agent' | 'terminal' | null {
  return Object.hasOwn(SESSION_OWNER, kind)
    ? SESSION_OWNER[kind as PersistedWorkspaceNodeKind]
    : null
}

/** Agent and terminal windows own a session; no other node kind does. */
export function ownsNodeSession(node: Pick<NodeControlNode, 'kind'>): boolean {
  return sessionOwner(node.kind) !== null
}

/**
 * Whether an agent or terminal window's session is running now. The Worker's session registry
 * decides whenever it is available (the same truth a stop acts on); without it (tests, plugins)
 * an agent falls back to its saved status and a terminal counts as not running, as its run
 * record shows it. What results report (delete rows, archive sessions) reads this; who may end a
 * session is decided with `sessionMayBeLive`, which counts doubt as live.
 */
export function isNodeSessionLive(
  node: Pick<NodeControlNode, 'id' | 'kind' | 'sessionId' | 'status' | 'endedAt' | 'exitCode'>,
  observe?: NodeControlTerminalRunObserver,
): boolean {
  const owner = sessionOwner(node.kind)
  if (owner === null || !node.sessionId) {
    return false
  }
  if (owner === 'terminal' && hasRecordedExit(node, owner)) {
    // The recorded end wins, as the terminal's run record shows it.
    return false
  }
  if (observe) {
    return observe(node.id, node.sessionId).session.status === 'running'
  }
  if (owner === 'terminal') {
    return false
  }
  return node.status === null ? !node.endedAt : LIVE_AGENT_STATUSES.has(node.status)
}

/**
 * The saved record says the session ended (a terminal's end, an agent's final status). One reading
 * of the terminal run record (`terminalRun.ts`): `endedAt` set is an end whatever the exit code; a
 * stop has none of its own and is recorded as `exitCode: null`.
 */
function hasRecordedExit(
  node: Pick<NodeControlNode, 'status' | 'endedAt' | 'exitCode'>,
  owner: 'agent' | 'terminal',
): boolean {
  if (owner === 'terminal') {
    return !!node.endedAt
  }
  return node.status === null ? !!node.endedAt : !LIVE_AGENT_STATUSES.has(node.status)
}

/**
 * For authorization only (who may end a session): whether the window's session may still be
 * running. The runtime is asked first: its "running" is live and its "exited" is ended. When it
 * cannot say (no observer, or a session it does not hold: a managed or remote runtime, a session
 * of another process) the session counts as live unless the saved record shows an exit. A recorded
 * exit alone never ends it: a runtime that still runs the session wins. Doubt binds the rule.
 */
export function sessionMayBeLive(
  node: Pick<NodeControlNode, 'id' | 'kind' | 'sessionId' | 'status' | 'endedAt' | 'exitCode'>,
  observe?: NodeControlTerminalRunObserver,
): boolean {
  const owner = sessionOwner(node.kind)
  if (owner === null || !node.sessionId) {
    return false
  }
  const status = observe?.(node.id, node.sessionId).session.status
  if (status === 'running') {
    return true
  }
  if (status === 'exited') {
    return false
  }
  return !hasRecordedExit(node, owner)
}
