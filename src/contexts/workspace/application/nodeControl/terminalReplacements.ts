import { createAppError } from '../../../../shared/errors/appError'
import { readUnknownOutcome } from '../../../../shared/errors/unknownOutcome'
import type { NodeControlWorkspace } from './nodeControlState'

interface ReplacementRecord {
  projectId: string
  by: string
  /** The caller's ID for the request that made this replacement; null when it sent none. */
  attemptId: string | null
}

/**
 * Which terminal took the place of which, while both still exist.
 *
 * A restart is "start the command in a new terminal, then delete the old one", sent by a client
 * as separate requests: two restarts of one terminal would each start the command. The Worker runs
 * node creations one at a time, so the first creation that names the terminal it replaces is the
 * restart; the next finds this record and starts nothing. The same restart asking again (its
 * answer was lost) names its `attemptId` and gets the terminal it started back, or, when another
 * Worker was to start it and did not answer, the error that says so: asking that Worker again could
 * start the command twice.
 *
 * Kept in memory: after a Worker restart no creation is in flight, and a record whose old or new
 * terminal is gone is forgotten.
 */
export class TerminalReplacements {
  private readonly byReplaced = new Map<string, ReplacementRecord>()
  private readonly unansweredByAttempt = new Map<
    string,
    { projectId: string; replaced: string; error: unknown }
  >()

  /** The replacement of `nodeId` that still exists beside it, if any. */
  public liveReplacement(
    projectId: string,
    nodeId: string,
    nodeIds: ReadonlySet<string>,
  ): { by: string; attemptId: string | null } | null {
    for (const [replaced, record] of this.byReplaced) {
      if (record.projectId === projectId && !(nodeIds.has(replaced) && nodeIds.has(record.by))) {
        this.byReplaced.delete(replaced)
      }
    }
    const record = this.byReplaced.get(nodeId)
    return record ? { by: record.by, attemptId: record.attemptId } : null
  }

  public record(projectId: string, replaced: string, by: string, attemptId?: string): void {
    this.byReplaced.set(replaced, { projectId, by, attemptId: attemptId ?? null })
  }

  /** Keeps the error of an attempt whose outcome is not known; any other failure started nothing. */
  public recordFailure(
    projectId: string,
    replaced: string,
    attemptId: string | undefined,
    error: unknown,
  ): void {
    if (attemptId !== undefined && readUnknownOutcome(error)) {
      this.unansweredByAttempt.set(attemptId, { projectId, replaced, error })
    }
  }

  /** The error this attempt to replace `nodeId` ended with, when its outcome is not known. */
  public unansweredAttempt(
    projectId: string,
    nodeId: string,
    attemptId: string | undefined,
    nodeIds: ReadonlySet<string>,
  ): unknown {
    for (const [attempt, record] of this.unansweredByAttempt) {
      if (record.projectId === projectId && !nodeIds.has(record.replaced)) {
        this.unansweredByAttempt.delete(attempt)
      }
    }
    const record = attemptId === undefined ? undefined : this.unansweredByAttempt.get(attemptId)
    return record?.projectId === projectId && record.replaced === nodeId ? record.error : null
  }
}

/**
 * Refuses, before anything is launched, to replace a terminal that is gone or that another
 * terminal already replaced and still stands beside, or to repeat an attempt whose outcome is not
 * known. Returns the replacement's ID when the same attempt asks again (the caller starts nothing and
 * answers with it), else null.
 */
export function assertReplaceable(
  workspace: NodeControlWorkspace,
  nodeId: string,
  replacements?: TerminalReplacements,
  attemptId?: string,
): string | null {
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
  const nodeIds = new Set(workspace.nodes.map(node => node.id))
  const live = replacements?.liveReplacement(workspace.id, nodeId, nodeIds)
  if (!live) {
    const unanswered = replacements?.unansweredAttempt(workspace.id, nodeId, attemptId, nodeIds)
    if (unanswered) {
      throw unanswered
    }
    return null
  }
  if (attemptId !== undefined && live.attemptId === attemptId) {
    return live.by
  }
  throw createAppError('node.unsupported_operation', {
    details: { reason: 'already_replaced', nodeId, replacedBy: live.by },
    debugMessage: `Terminal ${nodeId} was already replaced by terminal ${live.by}, which still exists. Nothing was started.`,
  })
}
