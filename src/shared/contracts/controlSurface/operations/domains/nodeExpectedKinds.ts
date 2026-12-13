import * as z from 'zod'
import { READABLE_CANVAS_NODE_KINDS, type ReadableCanvasNodeKind } from '../../../dto'

/**
 * The kinds a caller read before it names nodes by ID only. The Worker checks them on the snapshot
 * it writes on, so a node converted in between (note to task) is never the one changed.
 */
export const expectedKindsInput = z
  .array(z.enum(READABLE_CANVAS_NODE_KINDS))
  .min(1)
  .max(32)
  .optional()
  .describe(
    'Kinds every target must still have when the Worker writes; a target of another kind is refused',
  )

export function normalizeExpectedKinds(wire: ReadableCanvasNodeKind[] | undefined): {
  expectedKinds?: ReadableCanvasNodeKind[]
} {
  return wire === undefined ? {} : { expectedKinds: [...new Set(wire)] }
}
