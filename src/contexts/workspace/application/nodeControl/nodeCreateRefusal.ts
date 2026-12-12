import { createAppError, OpenCoveAppError } from '../../../../shared/errors/appError'
import {
  CANVAS_COORDINATE_LIMIT,
  isInCanvasDomain,
} from '../../../../shared/contracts/controlSurface/operations/canvasDomain'
import type { NodeControlWorkspace } from './nodeControlState'

type Named = { id: string; name: string }

/**
 * A layout refusal of node.create, restated for a node that does not exist. It names the Spaces
 * and the blocking node and sends facts only: `reason`, the Space involved, the container the
 * node would have joined and the blocking node when there is one. It sends no command: the
 * node has no ID to address, and the caller's own words are what a retry repeats (the CLI
 * rebuilds those). Any other error passes through unchanged.
 */
export function refusedCreate(
  error: unknown,
  after: NodeControlWorkspace,
  node: { id: string; kind: string },
  before?: NodeControlWorkspace,
): unknown {
  if (!(error instanceof OpenCoveAppError)) {
    return error
  }
  const details = (error.details ?? {}) as Record<string, unknown>
  if (typeof details.reason !== 'string') {
    return error
  }
  const reason = details.reason
  const spaceOf = (id: unknown): Named | undefined => {
    const found = after.spaces.find(space => space.id === id)
    return found ? { id: found.id, name: found.name } : undefined
  }
  const container = spaceOf(after.spaces.find(space => space.nodeIds.includes(node.id))?.id) ?? null
  const overlaps = Array.isArray(details.overlaps)
    ? (details.overlaps as { spaceId: string; otherSpaceId: string }[])
    : []
  const pair = overlaps[0]
  // The sibling a growing Space would cover; otherwise the Space the rectangle lies in.
  const space =
    reason === 'sibling_space_overlap' && pair
      ? spaceOf(pair.otherSpaceId === container?.id ? pair.spaceId : pair.otherSpaceId)
      : spaceOf(details.spaceId)
  const grown = pair
    ? spaceOf(pair.spaceId === space?.id ? pair.otherSpaceId : pair.spaceId)
    : undefined
  const coveredIds = Array.isArray(details.nodeIds) ? (details.nodeIds as unknown[]) : []
  const blockingId = details.blockingNodeId ?? details.nodeId ?? coveredIds[0]
  const blocking = after.nodes.find(item => item.id === blockingId && item.id !== node.id)
  const blockingNode = blocking ? { id: blocking.id, title: blocking.title } : undefined
  const quoted = (named: Named | undefined) => JSON.stringify(named?.name ?? '')
  const home = container ? `Space ${quoted(container)}` : 'the root canvas'
  const outside = Array.isArray(details.outside)
    ? (details.outside as { kind: string; name: string }[])
    : []
  const sentence =
    reason === 'outside_canvas_domain'
      ? outsideCanvasSentence(after, node, container, outside, before)
      : reason === 'sibling_space_overlap' && space && grown
        ? `A ${node.kind} at these coordinates would make Space ${quoted(grown)} grow over Space ${quoted(space)}.`
        : reason === 'inside_other_space' && space
          ? `These coordinates lie inside Space ${quoted(space)}, but the new ${node.kind} would belong to ${home}: coordinates never change membership.`
          : reason === 'outside_destination' && container
            ? `These coordinates lie outside Space ${quoted(container)}, where the new ${node.kind} would belong: coordinates never change membership.`
            : reason === 'covers_node' && space && blockingNode
              ? `A ${node.kind} at these coordinates would make Space ${quoted(space)} grow over ${JSON.stringify(blockingNode.title)}, which is not its member.`
              : blockingNode
                ? `A ${node.kind} at these coordinates would overlap ${JSON.stringify(blockingNode.title)}.`
                : `These coordinates were refused (${reason}).`
  return createAppError(error.code, {
    debugMessage: `${sentence} Nothing was created.`,
    details: {
      reason,
      ...(typeof details.spaceId === 'string' ? { spaceId: details.spaceId } : {}),
      ...(space ? { space } : {}),
      container,
      ...(blockingNode ? { blockingNode } : {}),
      ...(overlaps.length ? { overlaps } : {}),
      ...(details.destinationRect ? { destinationRect: details.destinationRect } : {}),
      ...(outside.length ? { outside } : {}),
    },
  })
}

/**
 * Names what would leave the canvas domain. When the node's Space already reached beyond the
 * domain before the create and the node itself would lie outside, it says both: two facts, not
 * a cause (the caller's own coordinates may be what crosses the limit).
 */
function outsideCanvasSentence(
  after: NodeControlWorkspace,
  node: { id: string; kind: string },
  container: Named | null,
  outside: { kind: string; name: string }[],
  before?: NodeControlWorkspace,
): string {
  const limit = `(every edge within ±${CANVAS_COORDINATE_LIMIT})`
  const created = after.nodes.find(item => item.id === node.id)
  const nodeOutside =
    !!created &&
    !isInCanvasDomain({ ...created.position, width: created.width, height: created.height })
  const spaceRect = before?.spaces.find(space => space.id === container?.id)?.rect
  if (container && nodeOutside && spaceRect && !isInCanvasDomain(spaceRect)) {
    return `The new ${node.kind} would lie outside the canvas ${limit}; Space ${JSON.stringify(container.name)} already reaches beyond it.`
  }
  if (nodeOutside) {
    return `The new ${node.kind} would lie outside the canvas ${limit}.`
  }
  const first = outside[0]
  return first
    ? `Placing the new ${node.kind} would put ${first.kind} ${JSON.stringify(first.name)} outside the canvas ${limit}.`
    : `Placing the new ${node.kind} would put a frame outside the canvas ${limit}.`
}
