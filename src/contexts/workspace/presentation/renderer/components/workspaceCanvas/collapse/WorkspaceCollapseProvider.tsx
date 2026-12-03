import { useEffect, useMemo, type ReactNode } from 'react'
import type { CanvasUiState } from '../../../store/canvasStore.ui'
import type { WorkspaceDocument } from '../../../store/workspaceDocument'
import { useCanvasDocument, useCanvasUi } from '../../../store/canvasStoreContext'
import { useCanvasCollapseStore } from '../../../store/useCanvasCollapseStore'
import { EMPTY_CANVAS_COLLAPSE, migrateLegacySpaceCollapse } from '../../../utils/canvasCollapse'
import { canRestoreCollapsedArrangement } from '../../../utils/canvasCollapseArrange'
import type { CanvasCollapseCommands } from './useCanvasCollapse'
import { WorkspaceCollapseContext } from './WorkspaceCollapseContext'

const selectNodes = (document: WorkspaceDocument) => document.nodes
const selectSpaces = (document: WorkspaceDocument) => document.spaces
const selectCollapseUndo = (ui: CanvasUiState) => ui.collapseUndo

/**
 * Builds the collapse context from the collapse store and the document, which it subscribes to
 * itself (S9 of #647): a collapse change or a document write renders this provider and the leaves
 * that read the context, not `WorkspaceCanvasInner`. It also runs the migration of Space
 * collapse. The actions come from `useCanvasCollapseCommands`, which Inner calls.
 */
export function WorkspaceCollapseProvider({
  workspaceId,
  commands,
  children,
}: {
  workspaceId: string
  commands: CanvasCollapseCommands
  children: ReactNode
}) {
  const nodes = useCanvasDocument(selectNodes)
  const spaces = useCanvasDocument(selectSpaces)
  const undoHistory = useCanvasUi(selectCollapseUndo)
  const storedState = useCanvasCollapseStore(
    store => store.workspaces[workspaceId] ?? EMPTY_CANVAS_COLLAPSE,
  )
  const update = useCanvasCollapseStore(store => store.update)
  const state = useMemo(
    // @compat canvas-space-collapse-legacy
    () => migrateLegacySpaceCollapse(storedState, spaces),
    [storedState, spaces],
  )
  useEffect(() => {
    if (state !== storedState) {
      // @compat canvas-space-collapse-legacy
      update(workspaceId, current => migrateLegacySpaceCollapse(current, spaces))
    }
  }, [state, storedState, spaces, workspaceId, update])

  const { toggleNode, revealNode, collapseAndArrange, undoArrange, getMotionDelay } = commands
  const value = useMemo(
    () => ({
      ...state,
      workspaceId,
      nodes,
      spaces,
      toggleNode,
      revealNode,
      collapseAndArrange,
      undoArrange,
      canUndoArrange: (id: string) => {
        const snapshot = undoHistory.get(id)
        return Boolean(snapshot && canRestoreCollapsedArrangement(snapshot, nodes, spaces, state))
      },
      getMotionDelay,
    }),
    [
      state,
      workspaceId,
      nodes,
      spaces,
      toggleNode,
      revealNode,
      collapseAndArrange,
      undoArrange,
      undoHistory,
      getMotionDelay,
    ],
  )

  return <WorkspaceCollapseContext value={value}>{children}</WorkspaceCollapseContext>
}
