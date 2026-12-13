import * as z from 'zod'
import { canvasCoordinate } from '../canvasDomain'
import { createAppError } from '../../../../errors/appError'
import type { MoveNodesInput } from '../../../dto'
import { defineOperation } from '../defineOperation'
import {
  nodeTargetExpectationsInput,
  normalizeNodeTargetExpectations,
} from './nodeTargetExpectations'

const nodeId = z.string().trim().min(1).max(256)

export const nodeMoveInput = z.strictObject({
  nodeIds: z.array(nodeId).min(1).max(50).describe('Nodes to move together, all in one project'),
  to: z
    .discriminatedUnion('kind', [
      z.strictObject({
        kind: z.literal('space'),
        spaceId: nodeId.describe('Destination Space ID'),
      }),
      z
        .strictObject({ kind: z.literal('root') })
        .describe('The project root canvas, outside every Space'),
    ])
    .optional()
    .describe(
      "Destination; omitted only with near placement, which uses the reference's container",
    ),
  placement: z
    .discriminatedUnion('kind', [
      z.strictObject({
        kind: z.literal('near'),
        nodeId: nodeId.describe('Reference node in the destination; the group goes beside it'),
      }),
      z.strictObject({
        kind: z.literal('at'),
        x: canvasCoordinate().describe('Canvas x of the group’s top-left corner'),
        y: canvasCoordinate().describe('Canvas y of the group’s top-left corner'),
      }),
    ])
    .optional()
    .describe('Where to put the nodes; omitted finds each node a free slot in the destination'),
  allowOverlap: z
    .boolean()
    .optional()
    .describe('Accept explicit coordinates that make sibling Spaces overlap'),
  dryRun: z.boolean().optional().describe('Report the planned result without writing'),
  ...nodeTargetExpectationsInput,
})

export function normalizeNodeMoveInput(wire: z.output<typeof nodeMoveInput>): MoveNodesInput {
  if (!wire.to && wire.placement?.kind !== 'near') {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Choose a destination with "to", or a reference node with near placement.',
    })
  }
  if (
    wire.placement?.kind === 'at' &&
    (!Number.isFinite(wire.placement.x) || !Number.isFinite(wire.placement.y))
  ) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Placement x and y must be finite numbers.',
    })
  }
  return {
    nodeIds: [...new Set(wire.nodeIds.map(id => id.trim()))],
    ...(wire.to ? { to: wire.to } : {}),
    ...(wire.placement ? { placement: wire.placement } : {}),
    ...(wire.allowOverlap ? { allowOverlap: true } : {}),
    ...(wire.dryRun ? { dryRun: true } : {}),
    ...normalizeNodeTargetExpectations(wire),
  }
}

export const nodeMoveOperation = defineOperation({
  id: 'node.move',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Move canvas nodes into a Space or onto the root canvas',
  input: nodeMoveInput,
  normalize: normalizeNodeMoveInput,
  errors: [
    'node.not_found',
    'space.not_found',
    'node.unsupported_operation',
    'layout.would_overlap',
    'persistence.unavailable',
    'persistence.invalid_state',
    'persistence.io_failed',
  ],
})
