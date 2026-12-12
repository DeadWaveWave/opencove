import { NOTE_APPEND_MAX_BYTES, utf8Bytes } from '../../../noteAppend'
import * as z from 'zod'
import {
  CANVAS_COORDINATE_LIMIT,
  isInCanvasDomain,
  lenientCanvasCoordinate,
  lenientCanvasLength,
} from '../canvasDomain'
import { defineOperation } from '../defineOperation'
import { normalizeCreateNotePayload, normalizeOptionalFiniteNumber } from '../syncStateNormalize'

/** The frame of a note whose x, y, width or height is not given (not a finite number). */
export const NOTE_CREATE_DEFAULT_FRAME = { x: 0, y: 0, width: 360, height: 260 } as const

/**
 * Each field alone is bounded; the frame the handler stores (defaults applied) must also lie in
 * the canvas domain, with a positive size. Non-numbers still mean "not
 * given", as they always did.
 */
function refineNoteFrame(
  payload: { x?: unknown; y?: unknown; width?: unknown; height?: unknown },
  context: z.RefinementCtx,
) {
  const frame = {
    x: normalizeOptionalFiniteNumber(payload.x) ?? NOTE_CREATE_DEFAULT_FRAME.x,
    y: normalizeOptionalFiniteNumber(payload.y) ?? NOTE_CREATE_DEFAULT_FRAME.y,
    width: normalizeOptionalFiniteNumber(payload.width) ?? NOTE_CREATE_DEFAULT_FRAME.width,
    height: normalizeOptionalFiniteNumber(payload.height) ?? NOTE_CREATE_DEFAULT_FRAME.height,
  }
  for (const field of ['width', 'height'] as const) {
    if (frame[field] <= 0) {
      context.addIssue({ code: 'custom', path: [field], message: 'Must be greater than 0' })
    }
  }
  if (frame.width > 0 && frame.height > 0 && !isInCanvasDomain(frame)) {
    context.addIssue({
      code: 'custom',
      path: [],
      message: `The note frame must lie inside the canvas: every edge within ±${CANVAS_COORDINATE_LIMIT}`,
    })
  }
}
export const noteCreateOperation = defineOperation({
  input: z
    .object({
      spaceId: z.string().describe('Space identifier'),
      text: z.unknown().optional().describe('Note text as a string; other values default to null'),
      title: z
        .unknown()
        .optional()
        .describe('Note title as a string; other values default to null'),
      x: lenientCanvasCoordinate()
        .optional()
        .describe('Horizontal position within the canvas domain; non-numbers default to null'),
      y: lenientCanvasCoordinate()
        .optional()
        .describe('Vertical position within the canvas domain; non-numbers default to null'),
      width: lenientCanvasLength()
        .optional()
        .describe('Note width within the canvas domain; non-numbers default to null'),
      height: lenientCanvasLength()
        .optional()
        .describe('Note height within the canvas domain; non-numbers default to null'),
    })
    .superRefine(refineNoteFrame),
  normalize: normalizeCreateNotePayload,
  compat: 'control-surface-legacy-validation',
  legacyNormalize: normalizeCreateNotePayload,
  errors: [
    'node.not_found',
    'space.not_found',
    'persistence.invalid_state',
    'persistence.io_failed',
    'persistence.unavailable',
  ],
  id: 'note.create',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Persist a note with text and geometry in the specified space',
})
export const noteAppendOperation = defineOperation({
  id: 'note.append',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Append text to a note with a blank line between entries',
  input: z.strictObject({
    nodeId: z.string().trim().min(1).describe('Full note node identifier'),
    text: z
      .string()
      .min(1)
      .refine(
        text => utf8Bytes(text) <= NOTE_APPEND_MAX_BYTES,
        'Append text must not exceed 65,536 UTF-8 bytes',
      )
      .describe('Literal text to append; 1 to 65,536 UTF-8 bytes'),
  }),
  errors: [
    'node.not_found',
    'persistence.invalid_state',
    'persistence.io_failed',
    'persistence.unavailable',
  ],
})
export const noteOperations = [noteCreateOperation, noteAppendOperation] as const
