import { useEffect, useLayoutEffect, useRef } from 'react'
import type { Node } from '@xyflow/react'
import type { TerminalNodeData, WorkspaceSpaceState } from '../../../types'
import { computeSpaceRectFromNodes } from '../../../utils/spaceLayout'
import { EMPTY_CANVAS_COLLAPSE, migrateLegacySpaceCollapse } from '../../../utils/canvasCollapse'
import { resolveCollapsedCardOverlaps } from '../../../utils/resolveCollapsedCardOverlaps'
import { useCanvasCollapseStore } from '../../../store/useCanvasCollapseStore'
import {
  useCanvasDocumentCommands,
  useCanvasSelectionCommands,
  useCanvasUiCommands,
  useReadCanvasSelection,
  useReadCanvasUi,
} from '../../../store/canvasStoreContext'
import { syncWorkspaceCanvasTestStateInTestWindow } from '../testHarness'
import { useCanvasNodeWriter } from './useCanvasNodeWriter'

const EMPTY_ID_SET: ReadonlySet<string> = new Set()

/**
 * The selection names only nodes and Spaces that exist (Decision 8 of #692 for Spaces). The set of a
 * list is built only when that list is not empty. It reads the committed nodes, never the live
 * overlay of a gesture. `CanvasEffects` calls it with the document it subscribed to, and with the
 * selected ids it subscribed to, so that an id written without a window behind it is dropped at
 * once, as on the base (the ids are the effect's key, the effect reads the selection itself).
 */
export function useCanvasSelectionRetain(
  nodes: Node<TerminalNodeData>[],
  spaces: WorkspaceSpaceState[],
  selectedNodeIds: readonly string[],
): void {
  const readSelection = useReadCanvasSelection()
  const selectionCommands = useCanvasSelectionCommands()

  useLayoutEffect(() => {
    const current = readSelection()
    if (current.nodeIds.length === 0 && current.spaceIds.length === 0) {
      return
    }

    selectionCommands.retain({
      nodeIds: current.nodeIds.length > 0 ? new Set(nodes.map(node => node.id)) : EMPTY_ID_SET,
      spaceIds: current.spaceIds.length > 0 ? new Set(spaces.map(space => space.id)) : EMPTY_ID_SET,
    })
  }, [nodes, readSelection, selectedNodeIds, selectionCommands, spaces])
}

/**
 * Keeps the Spaces of the document whole: a Space without a rect gets the rect of its windows, and
 * a rename of a Space that left the document is cancelled. Both are idempotent, so the development
 * replay of an effect writes nothing the second time.
 */
export function useSpaceDocumentRepair(
  nodes: Node<TerminalNodeData>[],
  spaces: WorkspaceSpaceState[],
): void {
  const documentCommands = useCanvasDocumentCommands()
  const readUi = useReadCanvasUi()
  const ui = useCanvasUiCommands()

  useEffect(() => {
    const spacesNeedingRect = spaces.filter(space => !space.rect)
    if (spacesNeedingRect.length === 0) {
      return
    }

    const nodeById = new Map(nodes.map(node => [node.id, node]))

    // The recipe fills the rect of the store's Spaces that lack one; the Spaces it returns are the
    // ones it was given when none needs a rect, so nothing is written then.
    documentCommands.updateSpaces(currentSpaces => {
      let hasUpdated = false

      const nextSpaces = currentSpaces.map(space => {
        if (space.rect) {
          return space
        }

        const ownedNodes = space.nodeIds
          .map(nodeId => nodeById.get(nodeId))
          .filter((node): node is Node<TerminalNodeData> => Boolean(node))

        if (ownedNodes.length === 0) {
          return space
        }

        hasUpdated = true
        return {
          ...space,
          rect: computeSpaceRectFromNodes(
            ownedNodes.map(node => ({
              x: node.position.x,
              y: node.position.y,
              width: node.data.width,
              height: node.data.height,
            })),
          ),
        }
      })

      return hasUpdated ? nextSpaces : currentSpaces
    })
  }, [documentCommands, nodes, spaces])

  useEffect(() => {
    const editingSpaceId = readUi().spaceRename?.spaceId
    if (editingSpaceId && !spaces.some(space => space.id === editingSpaceId)) {
      ui.cancelSpaceRename()
    }
  }, [readUi, spaces, ui])
}

/**
 * Once per opened canvas, as soon as it has windows: cards that still sit on the grid of the old
 * desktop icons overlap at card size, so overlapping groups are laid out again (see
 * `resolveCollapsedCardOverlaps`). Written and flushed only when something moved; a later overlap
 * the user makes by dragging is theirs to keep.
 */
export function useCollapsedCardOverlapRepair(
  workspaceId: string,
  nodes: Node<TerminalNodeData>[],
  spaces: WorkspaceSpaceState[],
): void {
  const { updateCanvasDocument } = useCanvasNodeWriter()
  const { requestPersistFlush } = useCanvasDocumentCommands()
  const repaired = useRef(false)

  useEffect(() => {
    if (repaired.current || nodes.length === 0) {
      return
    }
    repaired.current = true
    const stored =
      useCanvasCollapseStore.getState().workspaces[workspaceId] ?? EMPTY_CANVAS_COLLAPSE
    // @compat canvas-space-collapse-legacy
    const { collapsedNodeIds } = migrateLegacySpaceCollapse(stored, spaces)
    if (Object.keys(collapsedNodeIds).length < 2) {
      return
    }
    let moved = false
    updateCanvasDocument(
      current => {
        const result = resolveCollapsedCardOverlaps(current.nodes, current.spaces, collapsedNodeIds)
        moved = result !== null
        return result ?? current
      },
      { syncLayout: false },
    )
    if (moved) {
      requestPersistFlush()
    }
  }, [nodes, requestPersistFlush, spaces, updateCanvasDocument, workspaceId])
}

/** Publishes the committed nodes to the test window's state, and only there. */
export function useCanvasTestStateSync(nodes: Node<TerminalNodeData>[]): void {
  useLayoutEffect(() => {
    syncWorkspaceCanvasTestStateInTestWindow(nodes)
  }, [nodes])
}

/** Closes the explorer of a Space that is no longer in the document. */
export function useExplorerCloseOnMissingSpace(
  spaces: WorkspaceSpaceState[],
  openExplorerSpaceId: string | null,
  closeSpaceExplorer: () => void,
): void {
  useEffect(() => {
    if (openExplorerSpaceId && !spaces.some(space => space.id === openExplorerSpaceId)) {
      closeSpaceExplorer()
    }
  }, [closeSpaceExplorer, openExplorerSpaceId, spaces])
}
