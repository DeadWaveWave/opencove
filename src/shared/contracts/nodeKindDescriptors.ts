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

/** A session id that can name a live PTY: not empty and not blank. */
export function isLiveSessionId(sessionId: string | null | undefined): sessionId is string {
  return typeof sessionId === 'string' && sessionId.trim() !== ''
}
