import type { SpaceMoveReference } from './spaceLifecycle'
export interface BootstrapSpaceDto {
  id: string
  name: string
  directoryPath: string
  parentSpaceId?: string | null
  rect: { x: number; y: number; width: number; height: number } | null
}

export interface CreateSpaceResult {
  projectId: string
  spaceId: string
  mountId: string
  space: BootstrapSpaceDto
}

export interface AddProjectResult extends CreateSpaceResult {
  project: { id: string; name: string; path: string }
}

export interface CreateSpaceInput {
  projectId: string
  name: string
  directoryPath?: string
  /** Nodes that become members: root-canvas nodes are wrapped in place, others are moved in. */
  nodeIds?: string[]
  /** Accept a wrapping rectangle that newly overlaps a sibling Space. */
  allowOverlap?: boolean
  /** Place the new Space beside this root Space or root-canvas node; every member is moved in. */
  near?: SpaceMoveReference
  /** Validate and report; write nothing. */
  dryRun?: boolean
}

/** The side of the anchor a Space created with `near` took; `nearest` is not adjacent. */
export type SpaceNearSide = 'right' | 'below' | 'left' | 'above' | 'nearest'

export interface SpaceCreatePlacement {
  near: { id: string; kind: 'space' | 'node'; name: string }
  side: SpaceNearSide
}

export interface CreateTopLevelSpaceResult extends CreateSpaceResult {
  dryRun: boolean
  /** Unchanged in a dry run. */
  revision: number
  space: BootstrapSpaceDto & { nodeIds: string[] }
  /** Root-canvas nodes the new Space wraps where they are. */
  wrappedNodeIds: string[]
  /** Nodes moved in from other Spaces (placed automatically inside the new Space). */
  movedNodeIds: string[]
  /** Spaces and loose nodes pushed out of the new Space's way, as Create Space does. */
  pushed: PushedBystander[]
  /** Present when the input had `near`. */
  placement?: SpaceCreatePlacement
  warnings: string[]
}

/** A Space or loose node moved aside by a new Space (its members travel with a Space). */
export interface PushedBystander {
  id: string
  kind: 'space' | 'node'
  title: string
  from: { x: number; y: number }
  to: { x: number; y: number }
}
