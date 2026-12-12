import type { LabelColor } from '../../types/labelColor'

export interface SpaceUpdateFrame {
  x: number
  y: number
  width: number
  height: number
}

export type SpaceGrowSide = 'left' | 'top' | 'right' | 'bottom'

/** Pixels each side actually moved out under `grow`. */
export type SpaceGrowSides = Record<SpaceGrowSide, number>

/** What stopped one side of a `grow` short. */
export interface SpaceGrowBlocker {
  side: SpaceGrowSide
  kind: 'space' | 'node'
  id: string
  name: string
}

export interface UpdateSpaceInput {
  spaceId: string
  name?: string
  frame?: Partial<SpaceUpdateFrame>
  /** Null clears the label color. */
  labelColor?: LabelColor | null
  /**
   * Move every side outward by up to this many canvas units, each as far as it can without
   * covering a loose node or (unless allowOverlap) overlapping a sibling Space; excludes `frame`.
   */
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
  /** Present when `grow` was limited on some side: what each side actually grew. */
  grown?: SpaceGrowSides
  /** Present with `grown`: what stopped each limited side. */
  growLimitedBy?: SpaceGrowBlocker[]
  warnings: string[]
}
