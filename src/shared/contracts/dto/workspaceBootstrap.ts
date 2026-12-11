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
  /** Validate and report; write nothing. */
  dryRun?: boolean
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
  warnings: string[]
}
