import type { DurableNode } from '@shared/sync/durableNode'
import { normalizeDurableWorkspace } from '@shared/sync/durableWorkspace'
import type { PersistedTerminalNode, PersistedWorkspaceState } from '../../types'

/**
 * What the canvas reads. The durable form is decided in `@shared/sync`; hydration only presents it:
 * the durable `agent` of a terminal is its `terminalAgentBinding` here, and "none" is an absent key
 * where the canvas types say so.
 */
function presentNode(node: DurableNode): PersistedTerminalNode {
  const { agent, runtimeKind, sessionId, ...shared } = node
  return {
    ...shared,
    ...(sessionId ? { sessionId } : {}),
    runtimeKind: runtimeKind ?? undefined,
    terminalAgentBinding: node.kind === 'terminal' ? agent : null,
    agent: node.kind === 'agent' ? agent : null,
  }
}

/** Entries that cannot be used are left out, so a damaged document still opens. */
export function ensurePersistedWorkspace(workspace: unknown): PersistedWorkspaceState | null {
  const durable = normalizeDurableWorkspace(workspace)
  return durable && { ...durable, nodes: durable.nodes.map(presentNode) }
}
