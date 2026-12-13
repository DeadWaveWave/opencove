import type { CanvasNodeSummaryDto } from '../../../../shared/contracts/dto'
import {
  nodeState,
  titleMatches,
  type NodeTargetExpectations,
  type NodeTargetMismatchReason,
} from '../../../../shared/contracts/dto/nodeTargetMatch'
import { createAppError } from '../../../../shared/errors/appError'

const article = (kind: string) => (/^[aeiou]/.test(kind) ? 'an' : 'a')
const capitalized = (kind: string) => kind.charAt(0).toUpperCase() + kind.slice(1)
const quote = (value: string) => JSON.stringify(value)

/** Why a target no longer matches: one sentence without the outcome, and the details sent. */
export interface NodeTargetMismatch {
  reason: NodeTargetMismatchReason
  message: string
  details: { reason: NodeTargetMismatchReason; nodeId: string } & Record<string, unknown>
}

/**
 * The first way the node no longer matches what the caller selected it by (kind, then Space,
 * state, title), read from the summary of the snapshot the write commits on: the caller read it
 * earlier and another writer changed it since. Null when it still matches or nothing was named.
 */
export function nodeTargetMismatch(
  node: Pick<
    CanvasNodeSummaryDto,
    'id' | 'kind' | 'title' | 'spaceId' | 'status' | 'terminal' | 'data'
  >,
  expected: NodeTargetExpectations,
): NodeTargetMismatch | null {
  const { expectedKinds, expectedSpaceIds, expectedState, expectedTitles } = expected
  if (expectedKinds && !(expectedKinds as readonly string[]).includes(node.kind)) {
    const wanted =
      expectedKinds.length === 1
        ? `${article(expectedKinds[0])} ${expectedKinds[0]}`
        : `one of: ${expectedKinds.join(', ')}`
    return {
      reason: 'unexpected_kind',
      message: `Node ${quote(node.id)} is ${article(node.kind)} ${node.kind}, not ${wanted}.`,
      details: { reason: 'unexpected_kind', nodeId: node.id, kind: node.kind, expectedKinds },
    }
  }
  // Named by the title the caller selected it by, when that is the one thing that changed.
  const name = (title = node.title) => `${capitalized(node.kind)} ${quote(title || node.id)}`
  if (expectedSpaceIds && !expectedSpaceIds.includes(node.spaceId)) {
    return {
      reason: 'unexpected_space',
      message: `${name()} is ${node.spaceId === null ? 'on the root canvas' : 'in another Space'} now.`,
      details: {
        reason: 'unexpected_space',
        nodeId: node.id,
        kind: node.kind,
        spaceId: node.spaceId,
        expectedSpaceIds,
      },
    }
  }
  if (expectedState !== undefined) {
    const state = nodeState(node)
    if (state !== expectedState) {
      return {
        reason: 'unexpected_state',
        message:
          state === null
            ? `${name()} has no state, not ${expectedState}.`
            : `${name()} is ${state} now, not ${expectedState}.`,
        details: {
          reason: 'unexpected_state',
          nodeId: node.id,
          kind: node.kind,
          state,
          expectedState,
        },
      }
    }
  }
  if (expectedTitles && !titleMatches(node.title, expectedTitles)) {
    const message =
      expectedTitles.length === 1
        ? `${name(expectedTitles[0])} is titled ${quote(node.title)} now.`
        : `${name()} has none of the titles ${expectedTitles.map(quote).join(', ')} now.`
    return {
      reason: 'unexpected_title',
      message,
      details: {
        reason: 'unexpected_title',
        nodeId: node.id,
        kind: node.kind,
        title: node.title,
        expectedTitles,
      },
    }
  }
  return null
}

/** The refusal of a write that names one node or changes all of them at once: nothing changes. */
export function assertNodeTargetMatches(
  node: Parameters<typeof nodeTargetMismatch>[0],
  expected: NodeTargetExpectations,
): void {
  const mismatch = nodeTargetMismatch(node, expected)
  if (mismatch) {
    throw createAppError('node.unsupported_operation', {
      debugMessage: `${mismatch.message} Nothing was changed.`,
      details: mismatch.details,
    })
  }
}
