import { projectOwnedManagedClaudeNode } from './managedClaudeResumeProjection'
import type { NormalizedPersistedNodeContract } from '../contracts/normalizedPersistedAppState'
import { mergeValue } from './mergeValue'

interface NodeNaming {
  title: string
  titlePinnedByUser?: boolean
  titleIsLiteral?: boolean
}

function namingTuple(node: NodeNaming) {
  return [node.title, node.titlePinnedByUser === true, node.titleIsLiteral === true] as const
}

/** Explicit names outrank derived titles; peers merge their entire naming intent atomically. */
export function mergeNodeNaming(
  latest: NodeNaming,
  local: NodeNaming,
  ancestor: NodeNaming | null = null,
): NodeNaming {
  let source = local
  const latestPinned = latest.titlePinnedByUser === true
  if (latestPinned !== (local.titlePinnedByUser === true)) {
    // With an ancestor, the side that changed its pin wins, so clearing a name (an unpin) survives
    // a merge. Without one, the pin wins: an explicit name is never lost to a derived title.
    source = ancestor
      ? (ancestor.titlePinnedByUser === true) === latestPinned
        ? local
        : latest
      : latestPinned
        ? latest
        : local
  } else if (ancestor) {
    const latestName = namingTuple(latest)
    source =
      mergeValue(latestName, namingTuple(local), namingTuple(ancestor)) === latestName
        ? latest
        : local
  }
  return {
    title: source.title,
    titlePinnedByUser: source.titlePinnedByUser,
    titleIsLiteral: source.titleIsLiteral,
  }
}

/**
 * The lifecycle of a session travels with that session: `status`, `endedAt` and `exitCode` describe
 * the run of `sessionId`, so they are never merged apart from it. A relaunch (local session) keeps
 * its own lifecycle even when the other side recorded the old session's exit; a recorded exit of
 * the merged session wins (the Worker is its single writer).
 */
function mergeSessionLifecycle(
  latest: NormalizedPersistedNodeContract,
  local: NormalizedPersistedNodeContract,
  merged: NormalizedPersistedNodeContract,
): Pick<NormalizedPersistedNodeContract, 'status' | 'endedAt' | 'exitCode'> | null {
  if (merged.sessionId !== latest.sessionId && merged.sessionId === local.sessionId) {
    return { status: local.status, endedAt: local.endedAt, exitCode: local.exitCode }
  }
  const sessionId = merged.sessionId
  if (
    sessionId &&
    latest.sessionId === sessionId &&
    (latest.status === 'exited' || latest.status === 'failed') &&
    typeof latest.endedAt === 'string'
  ) {
    return { status: latest.status, endedAt: latest.endedAt, exitCode: latest.exitCode }
  }
  return null
}

export function mergePersistedNode(
  latest: NormalizedPersistedNodeContract,
  local: NormalizedPersistedNodeContract,
  ancestor: NormalizedPersistedNodeContract | null = null,
): NormalizedPersistedNodeContract {
  const merged = ancestor ? mergeValue(latest, local, ancestor) : local
  const lifecycle = ancestor ? mergeSessionLifecycle(latest, local, merged) : null
  return projectOwnedManagedClaudeNode(latest, {
    ...merged,
    ...lifecycle,
    ...mergeNodeNaming(latest, local, ancestor),
  })
}
