import {
  NODE_TARGET_MISMATCH_REASONS,
  type NodeTargetMismatchReason,
} from '../contracts/dto/nodeTargetMatch'

/** What changed, for the caller: one hint per reason the Worker refuses with. */
const hints: Record<NodeTargetMismatchReason, string> = {
  unexpected_kind: 'The node is not of the kind this command named. Read it with the next command.',
  unexpected_space:
    'The node left the Space this command selected in after it was listed. Read it with the next command.',
  unexpected_state:
    'The node changed state after this command selected it. Read it with the next command.',
  unexpected_title:
    'The node was renamed after this command selected it. Read it with the next command.',
}

/**
 * A write refused because its target no longer is what the caller selected it by (converted,
 * moved to another Space, in another state or renamed since it was read): the reason, the hint
 * that says what changed, and the node to read as it is now. The Worker's own sentence is the
 * message.
 */
export function nodeTargetChangedPresentation(error: {
  details?: unknown
}): { reason: NodeTargetMismatchReason; hint: string; nodeId: string } | undefined {
  const details = error.details as { reason?: unknown; nodeId?: unknown } | undefined
  const reason = NODE_TARGET_MISMATCH_REASONS.find(candidate => candidate === details?.reason)
  return reason && typeof details?.nodeId === 'string'
    ? { reason, hint: hints[reason], nodeId: details.nodeId }
    : undefined
}
