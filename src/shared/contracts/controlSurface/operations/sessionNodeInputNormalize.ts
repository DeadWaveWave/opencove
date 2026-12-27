import { normalizeNodeTargetExpectations } from './domains/nodeTargetExpectations'
import type { NodeTargetExpectations } from '../../dto/nodeTargetMatch'

export function normalizeStopNode(value: unknown): NodeTargetExpectations & {
  nodeId: string
  sessionId: string
  includingSelf?: true
  dryRun?: true
} {
  const input = value as {
    nodeId?: unknown
    sessionId?: unknown
    agentOnly?: unknown
    includingSelf?: unknown
    dryRun?: unknown
  } | null
  if (typeof input?.nodeId !== 'string' || typeof input.sessionId !== 'string') {
    throw new Error('Stopping a node requires its exact nodeId and sessionId.')
  }
  // agent stop is Close (node.delete) now. A caller that still asks for the agent-only guard must
  // not have it silently dropped: that would kill a shell it meant to spare.
  if (input.agentOnly !== undefined) {
    throw new Error('agentOnly is no longer supported; agent stop closes the window (node.delete).')
  }
  return {
    nodeId: input.nodeId,
    sessionId: input.sessionId,
    ...(input.includingSelf === true ? { includingSelf: true as const } : {}),
    ...(input.dryRun === true ? { dryRun: true as const } : {}),
    // Validated by the operation's schema before this runs.
    ...normalizeNodeTargetExpectations(
      value as Parameters<typeof normalizeNodeTargetExpectations>[0],
    ),
  }
}
export function normalizeWriteNode(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid session input.')
  }
  const input = value as Record<string, unknown>
  if (
    typeof input.nodeId !== 'string' ||
    !input.nodeId.trim() ||
    typeof input.sessionId !== 'string' ||
    !input.sessionId.trim() ||
    typeof input.data !== 'string' ||
    new TextEncoder().encode(input.data).byteLength > 32 * 1024
  ) {
    throw new Error('Session input requires a nodeId and at most 32 KiB of data.')
  }
  return { nodeId: input.nodeId.trim(), sessionId: input.sessionId.trim(), data: input.data }
}
