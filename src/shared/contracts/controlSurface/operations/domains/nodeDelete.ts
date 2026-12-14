import * as z from 'zod'
import { createAppError } from '../../../../errors/appError'
import type { DeleteNodeInput } from '../../../dto'
import {
  nodeTargetExpectationsInput,
  normalizeNodeTargetExpectations,
} from './nodeTargetExpectations'

export const NODE_DELETE_MAX_TARGETS = 50

export const nodeDeleteInput = z.strictObject({
  nodeId: z.string().optional().describe('One node to delete (the original single-node form)'),
  nodeIds: z
    .array(z.string().trim().min(1).max(256))
    .min(1)
    .max(NODE_DELETE_MAX_TARGETS)
    .optional()
    .describe('Nodes to delete together in one write'),
  dryRun: z.boolean().optional().describe('Report what would be deleted without writing'),
  includingSelf: z.boolean().optional().describe("Allow the set to contain the caller's own node"),
  ...nodeTargetExpectationsInput,
})

export function normalizeNodeDeleteInput(wire: z.output<typeof nodeDeleteInput>): DeleteNodeInput {
  const nodeId = wire.nodeId?.trim() ?? ''
  if (wire.nodeId !== undefined && wire.nodeIds !== undefined) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Use either nodeId or nodeIds, not both.',
    })
  }
  if (wire.nodeIds === undefined && !nodeId) {
    throw createAppError('common.invalid_input', { debugMessage: 'Missing nodeId.' })
  }
  return {
    ...(wire.nodeIds !== undefined
      ? { nodeIds: [...new Set(wire.nodeIds.map(id => id.trim()))] }
      : { nodeId }),
    ...(wire.dryRun ? { dryRun: true as const } : {}),
    ...(wire.includingSelf ? { includingSelf: true as const } : {}),
    ...normalizeNodeTargetExpectations(wire),
  }
}
