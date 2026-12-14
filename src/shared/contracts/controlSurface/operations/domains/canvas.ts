import { nodeSpaceLocator } from './nodeInputs'
import { withStrictInput } from './nodeInputValidation'
import { normalizeFocusPayload } from '../nodeQueriesNormalize'
import * as z from 'zod'
import { defineOperation } from '../defineOperation'
import { canvasArrangeInput, normalizeCanvasArrangeInput } from '../canvasArrangeInput'
const focusInput = z.strictObject({
  target: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('node'), nodeId: z.string() }),
    z.strictObject({ kind: z.literal('space'), locator: nodeSpaceLocator }),
  ]),
})

export const canvasFocusOperation = defineOperation({
  id: 'canvas.focus',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Move the canvas viewport to a node or space',
  input: focusInput,
  normalize: normalizeFocusPayload,
  compat: 'control-surface-legacy-validation',
  legacyNormalize: withStrictInput(focusInput, normalizeFocusPayload),
  errors: [
    'node.not_found',
    'space.not_found',
    'space.ambiguous',
    'worker.unavailable',
    'worktree.git_unavailable',
    'worktree.not_a_git_repo',
    'worktree.list_worktrees_failed',
    'persistence.unavailable',
    'persistence.invalid_state',
    'persistence.io_failed',
  ],
})
export const canvasArrangeOperation = defineOperation({
  id: 'canvas.arrange',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: "Arrange a project's root canvas or one space as the GUI's Arrange does",
  input: canvasArrangeInput,
  normalize: normalizeCanvasArrangeInput,
  errors: [
    'space.not_found',
    'persistence.invalid_state',
    'persistence.io_failed',
    'persistence.unavailable',
    'persistence.payload_too_large',
  ],
})
export const canvasOperations = [canvasFocusOperation, canvasArrangeOperation] as const
