import type { PersistedWorkspaceNodeKind } from './persistedAppState'

/**
 * Which node kinds own a PTY session (and so carry a `sessionId` and a live `terminalGeometry`).
 * A kind missing here is a compile error. Plugin kinds are an open set and own none.
 */
const NODE_KIND_HOSTS_PTY_SESSION: Record<PersistedWorkspaceNodeKind, boolean> = {
  terminal: true,
  agent: true,
  task: false,
  note: false,
  role: false,
  image: false,
  document: false,
  folder: false,
  website: false,
  plugin: false,
}

export function nodeKindHostsPtySession(kind: string): boolean {
  return (
    Object.hasOwn(NODE_KIND_HOSTS_PTY_SESSION, kind) &&
    NODE_KIND_HOSTS_PTY_SESSION[kind as PersistedWorkspaceNodeKind]
  )
}

/**
 * Which node kinds have their live scrollback owned by the Worker's terminal recovery (#919).
 * Agent nodes are excluded on purpose: recovery storage must not manufacture provider
 * conversation history. A kind missing here is a compile error.
 */
const NODE_KIND_HAS_WORKER_SCROLLBACK: Record<PersistedWorkspaceNodeKind, boolean> = {
  terminal: true,
  agent: false,
  task: false,
  note: false,
  role: false,
  image: false,
  document: false,
  folder: false,
  website: false,
  plugin: false,
}

export function nodeKindHasWorkerScrollback(kind: string): boolean {
  return (
    Object.hasOwn(NODE_KIND_HAS_WORKER_SCROLLBACK, kind) &&
    NODE_KIND_HAS_WORKER_SCROLLBACK[kind as PersistedWorkspaceNodeKind]
  )
}

/** A session id that can name a live PTY: not empty and not blank. */
export function isLiveSessionId(sessionId: string | null | undefined): sessionId is string {
  return typeof sessionId === 'string' && sessionId.trim() !== ''
}
