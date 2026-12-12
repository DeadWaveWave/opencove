import * as z from 'zod'

/**
 * The canvas's numeric domain, for every geometry value a caller can send (security H1). The
 * layout planners search and allocate over canvas units; values far beyond what a person can draw
 * (1e308, or 2e16, past which a double cannot step by 1) made them spin. A person's canvas spans a
 * few thousand units, a large one some hundred thousand: the limits leave room for any real
 * canvas and refuse the rest with `common.invalid_input`, naming the field and the limit.
 */
export const CANVAS_COORDINATE_LIMIT = 10_000_000
/** Widths, heights, offsets moved by, and grow amounts. */
export const CANVAS_SIZE_LIMIT = 1_000_000

/** A canvas x or y: |value| ≤ CANVAS_COORDINATE_LIMIT. */
export const canvasCoordinate = () =>
  z.number().min(-CANVAS_COORDINATE_LIMIT).max(CANVAS_COORDINATE_LIMIT)

/** A canvas offset (dx, dy): |value| ≤ CANVAS_SIZE_LIMIT. */
export const canvasOffset = () => z.number().min(-CANVAS_SIZE_LIMIT).max(CANVAS_SIZE_LIMIT)

/** A width, height or amount: 0 < value ≤ CANVAS_SIZE_LIMIT. */
export const canvasSize = () => z.number().positive().max(CANVAS_SIZE_LIMIT)

/**
 * A lenient geometry field (`note.create`): a finite number must lie within ±`limit`; any other
 * value (null, a string, NaN, …) is still accepted, and its normalizer stores it as null, exactly
 * as before. The exported JSON Schema states both (JSON Schema bounds apply to numbers only), so
 * the bounds check (`canvasDomainBounds.spec`) sees the number.
 */
const lenientGeometry = (limit: number) =>
  z
    .unknown()
    .superRefine((value, context) => {
      if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) > limit) {
        context.addIssue({
          code: 'custom',
          message:
            value > 0
              ? `Too big: expected number to be <=${limit}`
              : `Too small: expected number to be >=-${limit}`,
        })
      }
    })
    .meta({
      type: ['number', 'null', 'string', 'boolean', 'array', 'object'],
      minimum: -limit,
      maximum: limit,
    })
/** A lenient x or y: see `lenientGeometry`. */
export const lenientCanvasCoordinate = () => lenientGeometry(CANVAS_COORDINATE_LIMIT)
/** A lenient width or height (any sign, as its normalizer keeps it): see `lenientGeometry`. */
export const lenientCanvasLength = () => lenientGeometry(CANVAS_SIZE_LIMIT)

/**
 * Whether a stored rect lies inside the canvas domain: every edge within ±CANVAS_COORDINATE_LIMIT.
 * Per-call bounds keep each input in range; this bounds what repeated calls add up to.
 */
export function isInCanvasDomain(rect: {
  x: number
  y: number
  width: number
  height: number
}): boolean {
  const edges = [rect.x, rect.y, rect.x + rect.width, rect.y + rect.height]
  return edges.every(edge => Number.isFinite(edge) && Math.abs(edge) <= CANVAS_COORDINATE_LIMIT)
}
