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
}

export interface UpdateSpaceResult {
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
}
