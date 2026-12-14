import * as z from 'zod'
import { canvasCoordinate, canvasSize } from './canvasDomain'
import type { UpdateSpaceInput } from '../../dto/spaceUpdate'
import { createAppError } from '../../../errors/appError'
import { normalizeBootstrapInput } from './workspaceBootstrapNormalize'
import { LABEL_COLORS } from '../../../types/labelColor'

export const spaceUpdateInput = z.strictObject({
  spaceId: z.string().describe('Identifier of the space to update'),
  name: z.string().optional().describe('Nonblank space name; surrounding whitespace is removed'),
  frame: z
    .strictObject({
      x: canvasCoordinate()
        .optional()
        .describe('Requested horizontal boundary position; contents stay in place'),
      y: canvasCoordinate()
        .optional()
        .describe('Requested vertical boundary position; contents stay in place'),
      width: canvasSize().optional().describe('Positive boundary width'),
      height: canvasSize().optional().describe('Positive boundary height'),
    })
    .optional()
    .describe('Partial boundary; expands as needed around fixed contents'),
  labelColor: z
    .enum(LABEL_COLORS)
    .nullable()
    .optional()
    .describe('Space label color; null clears it'),
  grow: canvasSize()
    .optional()
    .describe(
      'Move each side outward by up to this many canvas units, stopping short of loose nodes and sibling spaces',
    ),
  allowOverlap: z
    .boolean()
    .optional()
    .describe('Accept a frame that newly overlaps a sibling space'),
  dryRun: z.boolean().optional().describe('Validate and report without saving'),
})

export function normalizeSpaceUpdateInput(input: UpdateSpaceInput): UpdateSpaceInput {
  if (
    input.name === undefined &&
    input.frame === undefined &&
    input.grow === undefined &&
    input.labelColor === undefined
  ) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Supply a name, frame, grow or label color to update the space.',
    })
  }
  if (input.grow !== undefined && input.frame !== undefined) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Supply either a frame or grow, not both.',
    })
  }
  if (input.frame && !Object.values(input.frame).some(value => value !== undefined)) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Supply at least one of x, y, width or height.',
    })
  }
  const strings = normalizeBootstrapInput({ spaceId: input.spaceId, name: input.name })
  return {
    ...strings,
    ...(input.frame ? { frame: { ...input.frame } } : {}),
    ...(input.grow !== undefined ? { grow: input.grow } : {}),
    ...(input.labelColor !== undefined ? { labelColor: input.labelColor } : {}),
    ...(input.allowOverlap ? { allowOverlap: true } : {}),
    ...(input.dryRun ? { dryRun: true } : {}),
  }
}
