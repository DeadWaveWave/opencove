import * as z from 'zod'
import { READABLE_CANVAS_NODE_KINDS } from '../../../dto/nodeControl'
import type { NodeTargetExpectations } from '../../../dto/nodeTargetMatch'

/**
 * What a caller selected its targets by, sent with a write that names them by ID only. The Worker
 * checks each field on the snapshot it writes on, so a node changed in between (converted, moved
 * to another Space, reopened, renamed) is never the one changed. One definition for every write
 * that takes them (node.delete, node.move, node.update).
 */
export const nodeTargetExpectationsInput = {
  expectedKinds: z
    .array(z.enum(READABLE_CANVAS_NODE_KINDS))
    .min(1)
    .max(32)
    .optional()
    .describe(
      'Kinds every target must still have when the Worker writes; a target of another kind is refused',
    ),
  expectedState: z
    .string()
    .min(1)
    .max(32)
    .optional()
    .describe(
      'State every target must still be in when the Worker writes, in the --state words of its kind (task: todo|doing|ai_done|done; terminal: running|exited|unknown; agent: its status); a target in another state is refused',
    ),
  expectedTitles: z
    .array(z.string().min(1).max(512))
    .min(1)
    .max(32)
    .optional()
    .describe(
      'Titles (exact, any case) one of which every target must still have when the Worker writes; a target titled otherwise is refused',
    ),
  expectedSpaceIds: z
    .array(z.string().trim().min(1).max(256).nullable())
    .min(1)
    .max(64)
    .optional()
    .describe(
      'Spaces (null: the root canvas) one of which every target must still be in when the Worker writes; a target elsewhere is refused',
    ),
}

type Wire = {
  [K in keyof typeof nodeTargetExpectationsInput]?: z.output<
    (typeof nodeTargetExpectationsInput)[K]
  >
}

export function normalizeNodeTargetExpectations(wire: Wire): NodeTargetExpectations {
  return {
    ...(wire.expectedKinds !== undefined
      ? { expectedKinds: [...new Set(wire.expectedKinds)] }
      : {}),
    ...(wire.expectedState !== undefined ? { expectedState: wire.expectedState } : {}),
    ...(wire.expectedTitles !== undefined
      ? { expectedTitles: [...new Set(wire.expectedTitles)] }
      : {}),
    ...(wire.expectedSpaceIds !== undefined
      ? { expectedSpaceIds: [...new Set(wire.expectedSpaceIds)] }
      : {}),
  }
}
