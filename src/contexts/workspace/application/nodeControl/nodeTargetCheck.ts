import type { NodeTargetExpectations } from '../../../../shared/contracts/dto/nodeTargetMatch'
import { toCanvasNodeSummary } from './nodeDtos'
import type { findNodeForNodeControl } from './nodeDtos'
import type { NodeControlTerminalRunObserver } from './nodeControlState'
import { assertNodeTargetMatches } from './nodeTargetExpectations'

/**
 * Refuses a write that names one node when the node, read now with the same summary the CLI
 * filters with, is no longer what the caller selected it by (kind, Space, state, title). For
 * writes outside the node-control use cases that still act on a node found by ID, such as the
 * stop of its session: the process does not come back, so the check precedes the kill.
 */
export function assertFoundNodeMatches(
  found: NonNullable<ReturnType<typeof findNodeForNodeControl>>,
  expected: NodeTargetExpectations,
  observeTerminalRun?: NodeControlTerminalRunObserver,
): void {
  assertNodeTargetMatches(
    toCanvasNodeSummary({
      node: found.node,
      workspace: found.workspace,
      spaceId: found.spaceId,
      observeTerminalRun,
    }),
    expected,
  )
}
