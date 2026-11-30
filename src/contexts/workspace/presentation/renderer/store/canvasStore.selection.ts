import type { CanvasSliceWrite } from './canvasStore'

export interface CanvasSelectionState {
  /** Document order, as written. */
  readonly nodeIds: readonly string[]
  /** De-duplicated and sorted with localeCompare. */
  readonly spaceIds: readonly string[]
  /**
   * Whether the selected windows are dragged by their whole surface. It is derived from the
   * selection, so the writers set it in the same store update as the ids. Per workspace: it resets
   * with the store.
   */
  readonly dragSurfaceMode: boolean
}

/** Selector of the drag-surface mode, for `useCanvasSelection`. */
export const selectNodeIds = (selection: CanvasSelectionState): readonly string[] =>
  selection.nodeIds

export const selectDragSurfaceMode = (selection: CanvasSelectionState): boolean =>
  selection.dragSurfaceMode

/** The mode a writer sets with its ids; leaving it out keeps the stored one. */
export interface CanvasSelectionWriteOptions {
  readonly dragSurfaceMode?: boolean
}

export interface CanvasSelectionCommands {
  /** Spaces unchanged. */
  setNodeIds(nodeIds: readonly string[], options?: CanvasSelectionWriteOptions): void
  /** Nodes unchanged. */
  setSpaceIds(spaceIds: readonly string[], options?: CanvasSelectionWriteOptions): void
  select(
    next: { nodeIds: readonly string[]; spaceIds: readonly string[] } & CanvasSelectionWriteOptions,
  ): void
  /** Also sets the mode to false. */
  clear(): void
  /** Drops ids that are not in the sets; no-op when nothing is dropped. */
  retain(existing: { nodeIds: ReadonlySet<string>; spaceIds: ReadonlySet<string> }): void
}

const EMPTY: readonly string[] = []

export function createInitialCanvasSelectionState(): CanvasSelectionState {
  return { nodeIds: EMPTY, spaceIds: EMPTY, dragSurfaceMode: false }
}

function areEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

function toSortedUnique(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort((left, right) => left.localeCompare(right))
}

/** The old list when equal, so an unchanged list keeps its reference. */
function keepIfEqual(current: readonly string[], next: readonly string[]): readonly string[] {
  return areEqual(current, next) ? current : next
}

export function createCanvasSelectionCommands(
  write: CanvasSliceWrite<CanvasSelectionState>,
): CanvasSelectionCommands {
  const apply = (
    state: CanvasSelectionState,
    nodeIds: readonly string[],
    spaceIds: readonly string[],
    dragSurfaceMode: boolean = state.dragSurfaceMode,
  ): CanvasSelectionState => {
    const nextNodeIds = keepIfEqual(state.nodeIds, nodeIds)
    const nextSpaceIds = keepIfEqual(state.spaceIds, spaceIds)
    return nextNodeIds === state.nodeIds &&
      nextSpaceIds === state.spaceIds &&
      dragSurfaceMode === state.dragSurfaceMode
      ? state
      : { nodeIds: nextNodeIds, spaceIds: nextSpaceIds, dragSurfaceMode }
  }

  return {
    setNodeIds: (nodeIds, options) =>
      write(state => apply(state, [...nodeIds], state.spaceIds, options?.dragSurfaceMode)),
    setSpaceIds: (spaceIds, options) =>
      write(state =>
        apply(state, state.nodeIds, toSortedUnique(spaceIds), options?.dragSurfaceMode),
      ),
    select: next =>
      write(state =>
        apply(state, [...next.nodeIds], toSortedUnique(next.spaceIds), next.dragSurfaceMode),
      ),
    clear: () => write(state => apply(state, EMPTY, EMPTY, false)),
    retain: existing =>
      write(state =>
        apply(
          state,
          state.nodeIds.filter(id => existing.nodeIds.has(id)),
          state.spaceIds.filter(id => existing.spaceIds.has(id)),
        ),
      ),
  }
}
