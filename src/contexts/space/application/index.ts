export {
  findNewSiblingSpaceOverlaps,
  rectsOverlap,
  type SpaceOverlapPair,
} from './spaceSiblingOverlap'
export { isRectInsideRect } from './spaceContainment'
export type { RectLike } from './spaceContainment'
export { createChildSpace, type CreateChildSpaceResult } from './createChildSpace'
export { expandRectToContain, growSpaceAncestors } from './spaceGeometryGrowth'
export { collectAncestorSpaces, collectSpaceSubtree, mapNodeIdToOwningSpaceId } from './spaceTree'
export { resolveLaunchLocation, type LaunchRequest } from './resolveLaunchLocation'
export {
  loadRootCanvasDirectory,
  resolveRootCanvasDirectory,
  resolveSpaceDirectory,
  resolveUnrecordedWindowDirectory,
  type RootCanvasDirectory,
  type UnrecordedWindowDirectory,
} from './rootCanvasDirectory'
export { resolveSpaceWorktreeBindings, type SpaceWorktreeBinding } from './spaceWorktreeEligibility'
export { resolveSpaceArchiveScope } from './spaceArchiveScope'
export { computeSpaceDirectoryUpdate } from './updateSpaceDirectory'
