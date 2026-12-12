import * as z from 'zod'
import { canvasSize } from './canvasDomain'
import type { CanvasArrangeInput } from '../../dto/canvasArrange'
import { createAppError } from '../../../errors/appError'
import { normalizeBootstrapInput } from './workspaceBootstrapNormalize'

export const canvasArrangeInput = z.strictObject({
  projectId: z
    .string()
    .optional()
    .describe('Project whose root canvas is arranged; implied by spaceId when omitted'),
  spaceId: z
    .string()
    .optional()
    .describe('Arrange the windows inside this space instead of the root canvas'),
  dryRun: z.boolean().optional().describe('Report the planned layout without writing it'),
  viewport: z
    .strictObject({
      width: canvasSize().describe('Canvas width in pixels'),
      height: canvasSize().describe('Canvas height in pixels'),
    })
    .optional()
    .describe('Canvas size the layout is planned for; defaults to 1440 x 900'),
})

export function normalizeCanvasArrangeInput(input: CanvasArrangeInput): CanvasArrangeInput {
  if (input.projectId === undefined && input.spaceId === undefined) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Supply a projectId or a spaceId to arrange.',
    })
  }
  const ids = normalizeBootstrapInput({ projectId: input.projectId, spaceId: input.spaceId })
  return {
    ...(ids.projectId !== undefined ? { projectId: ids.projectId } : {}),
    ...(ids.spaceId !== undefined ? { spaceId: ids.spaceId } : {}),
    ...(input.dryRun !== undefined ? { dryRun: input.dryRun } : {}),
    ...(input.viewport ? { viewport: { ...input.viewport } } : {}),
  }
}
