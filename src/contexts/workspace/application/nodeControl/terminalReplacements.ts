import { createAppError } from '../../../../shared/errors/appError'
import type { NodeControlWorkspace } from './nodeControlState'

/**
 * Which terminal took the place of which, while both still exist.
 *
 * A restart is "start the command in a new terminal, then delete the old one", sent by a client
 * as separate requests: two restarts of one terminal would each start the command. The Worker runs
 * node creations one at a time, so the first creation that names the terminal it replaces is the
 * restart; the next finds this record and starts nothing.
 *
 * Kept in memory: after a Worker restart no creation is in flight, and a record whose old or new
 * terminal is gone is forgotten.
 */
export class TerminalReplacements {
  private readonly byReplaced = new Map<string, { projectId: string; by: string }>()

  /** The terminal that replaced `nodeId` and still exists beside it, if any. */
  public liveReplacement(
    projectId: string,
    nodeId: string,
    nodeIds: ReadonlySet<string>,
  ): string | null {
    for (const [replaced, record] of this.byReplaced) {
      if (record.projectId === projectId && !(nodeIds.has(replaced) && nodeIds.has(record.by))) {
        this.byReplaced.delete(replaced)
      }
    }
    return this.byReplaced.get(nodeId)?.by ?? null
  }

  public record(projectId: string, replaced: string, by: string): void {
    this.byReplaced.set(replaced, { projectId, by })
  }
}

/**
 * Refuses, before anything is launched, to replace a terminal that is gone or that another
 * terminal already replaced and still stands beside.
 */
export function assertReplaceable(
  workspace: NodeControlWorkspace,
  nodeId: string,
  replacements?: TerminalReplacements,
): void {
  const replaced = workspace.nodes.find(node => node.id === nodeId)
  if (!replaced) {
    throw createAppError('node.not_found', {
      details: { nodeId, reason: 'replaced_node_gone' },
      debugMessage: `Terminal ${nodeId} is gone. Nothing was started.`,
    })
  }
  if (replaced.kind !== 'terminal') {
    throw createAppError('common.invalid_input', {
      debugMessage: 'replaces names the terminal a new terminal takes the place of.',
    })
  }
  const by = replacements?.liveReplacement(
    workspace.id,
    nodeId,
    new Set(workspace.nodes.map(node => node.id)),
  )
  if (by) {
    throw createAppError('node.unsupported_operation', {
      details: { reason: 'already_replaced', nodeId, replacedBy: by },
      debugMessage: `Terminal ${nodeId} was already replaced by terminal ${by}, which still exists. Nothing was started.`,
    })
  }
}
