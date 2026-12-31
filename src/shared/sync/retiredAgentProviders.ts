// @compat-file retired-gemini-agent-nodes

import { isRetiredAgentProviderId } from '../contracts/recordedAgentProvider'
import { isRecord } from './persistedStateValidationPrimitives'

function namesRetiredAgent(value: unknown): boolean {
  return isRecord(value) && isRetiredAgentProviderId(value.provider)
}

/** Only a role chooses an agent here; a plugin may give the same field another meaning. */
function withoutRetiredRoleAgent({ kind, task }: Record<string, unknown>): { task?: object } {
  if (kind !== 'role' || !isRecord(task) || !isRetiredAgentProviderId(task.selectedProvider)) {
    return {}
  }
  return { task: { ...task, selectedProvider: null } }
}

/**
 * A window on the canvas as this version reads it: whatever could still start a removed agent no
 * longer names it. An agent window becomes a plain terminal in the same place, a terminal loses its
 * hint and its conversation, and a role goes back to the default agent. The history in the same
 * window keeps the name (`RecordedAgentProviderId`). The Worker, the validation and the durable form
 * all read a window through this, so a document that an older Home did not convert opens too.
 */
export function retireRemovedAgent<TNode>(node: TNode): TNode {
  if (!isRecord(node)) {
    return node
  }
  return {
    ...node,
    ...(namesRetiredAgent(node.agent)
      ? { kind: 'terminal', agent: null, sidebarSortOrder: null }
      : {}),
    ...(namesRetiredAgent(node.terminalAgentBinding) ? { terminalAgentBinding: null } : {}),
    ...(isRetiredAgentProviderId(node.terminalProviderHint) ? { terminalProviderHint: null } : {}),
    ...withoutRetiredRoleAgent(node),
  }
}
