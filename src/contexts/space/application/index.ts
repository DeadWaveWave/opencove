export {
  findNewSiblingSpaceOverlaps,
  rectsOverlap,
  type SpaceOverlapPair,
} from './spaceSiblingOverlap'
export { isRectInsideRect } from './spaceContainment'
export type { RectLike } from './spaceContainment'
export { growSpaceAncestors } from './spaceGeometryGrowth'
export { collectAncestorSpaces, collectSpaceSubtree } from './spaceTree'
export { resolveSpaceWorkingDirectory } from './resolveSpaceWorkingDirectory'
export { resolveSpaceWorktreeBindings, type SpaceWorktreeBinding } from './spaceWorktreeEligibility'
export { resolveSpaceArchiveScope } from './spaceArchiveScope'
