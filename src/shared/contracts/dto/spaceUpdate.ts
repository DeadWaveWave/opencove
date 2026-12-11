import type { LabelColor } from '../../types/labelColor'

export interface SpaceUpdateFrame {
  x: number
  y: number
  width: number
  height: number
}

export interface UpdateSpaceInput {
  spaceId: string
  name?: string
  frame?: Partial<SpaceUpdateFrame>
  /** Null clears the label color. */
  labelColor?: LabelColor | null
  /** Move every side of the boundary outward by this many canvas units; excludes `frame`. */
  grow?: number
  /** Accept explicit geometry that newly overlaps a sibling Space. */
  allowOverlap?: boolean
  /** Validate and report; write nothing. */
  dryRun?: boolean
}

export interface UpdateSpaceResult {
  /** True when the update changes (or, in a dry run, would change) the Space or its ancestors. */
  changed: boolean
  dryRun: boolean
  /** Unchanged in a dry run or a no-op. */
  revision: number
  id: string
  name: string
  projectId: string
  parentSpaceId: string | null
  rect: SpaceUpdateFrame | null
  directoryPath: string
  // @compat space-update-legacy-node-move
  /** Retained for compatibility; boundary updates never move nodes. */
  movedNodeIds: []
  appliedFrame?: SpaceUpdateFrame
  frameAdjusted?: boolean
  /** Present when the update set or cleared the label color. */
  labelColor?: LabelColor | null
  /** The boundary before and after the update; null for a Space without a stored boundary. */
  from: SpaceUpdateFrame | null
  to: SpaceUpdateFrame | null
  warnings: string[]
}
