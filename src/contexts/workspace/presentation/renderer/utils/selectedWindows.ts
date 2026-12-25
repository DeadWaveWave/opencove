import type { WorkspaceSpaceState } from '../types'
import { collectSpaceNodeIds } from './canvasCollapse'

/**
 * The windows a selection stands for: the selected ones, and every window inside a selected Space
 * and its child Spaces. A marquee that starts on the canvas takes a Space as one thing, so what is
 * done to the selection has to reach the windows in it.
 */
export function collectSelectedWindowIds(
  selection: { nodeIds: readonly string[]; spaceIds: readonly string[] },
  spaces: WorkspaceSpaceState[],
): Set<string> {
  return new Set([
    ...selection.nodeIds,
    ...selection.spaceIds.flatMap(id => [...collectSpaceNodeIds(id, spaces)]),
  ])
}
