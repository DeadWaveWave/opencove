import { useCallback } from 'react'
import type { Node } from '@xyflow/react'
import type { WorkspacePathOpenerRef } from '@shared/contracts/dto'
import type { TerminalNodeData } from '../../../types'
import type { SpaceWorktreeOperationPhase, SpaceWorktreeOperationState } from '../types'
import {
  useCanvasUiCommands,
  useCanvasWorktreeOperationCommands,
  useReadCanvasDocument,
} from '../../../store/canvasStoreContext'

export function useWorkspaceCanvasSpaceUi({
  workspacePath,
  handlePaneClick,
  handlePaneContextMenu,
  handleNodeContextMenu,
  handleSelectionContextMenu,
}: {
  workspacePath: string
  handlePaneClick: (event: React.MouseEvent | MouseEvent) => void
  handlePaneContextMenu: (event: React.MouseEvent | MouseEvent) => void
  handleNodeContextMenu: (event: React.MouseEvent, node: Node<TerminalNodeData>) => void
  handleSelectionContextMenu: (
    event: React.MouseEvent,
    selectedNodes: Node<TerminalNodeData>[],
  ) => void
}): {
  onCanvasClick: () => void
  onPaneClick: (event: React.MouseEvent | MouseEvent) => void
  onPaneContextMenu: (event: React.MouseEvent | MouseEvent) => void
  onNodeContextMenu: (event: React.MouseEvent, node: Node<TerminalNodeData>) => void
  onSelectionContextMenu: (event: React.MouseEvent, selectedNodes: Node<TerminalNodeData>[]) => void
  openSpaceActionMenu: (spaceId: string, anchor: { x: number; y: number }) => void
  copySpacePath: (spaceId: string) => Promise<void>
  openSpacePath: (spaceId: string, openerId: WorkspacePathOpenerRef) => Promise<void>
  openSpaceCreateWorktree: (spaceId: string, anchor: { x: number; y: number }) => void
  openSpaceArchive: (spaceId: string, anchor: { x: number; y: number }) => void
  closeSpaceWorktree: (operationId: string) => void
  setSpaceWorktreeOperationPhase: (operationId: string, phase: SpaceWorktreeOperationPhase) => void
} {
  const ui = useCanvasUiCommands()
  const operations = useCanvasWorktreeOperationCommands()
  const readDocument = useReadCanvasDocument()

  const resolveSpacePath = useCallback(
    (spaceId: string): string => {
      const space = readDocument().spaces.find(candidate => candidate.id === spaceId)
      if (!space) {
        return workspacePath
      }

      const trimmed = space.directoryPath.trim()
      return trimmed.length > 0 ? trimmed : workspacePath
    },
    [readDocument, workspacePath],
  )

  const onCanvasClick = useCallback(() => {
    ui.closeSpaceActionMenu()
    ui.cancelSpaceRename()
  }, [ui])

  const onPaneClick = useCallback(
    (event: React.MouseEvent | MouseEvent) => {
      ui.closeSpaceActionMenu()
      handlePaneClick(event)
    },
    [handlePaneClick, ui],
  )

  const onPaneContextMenu = useCallback(
    (event: React.MouseEvent | MouseEvent) => {
      ui.closeSpaceActionMenu()
      handlePaneContextMenu(event)
    },
    [handlePaneContextMenu, ui],
  )

  const onNodeContextMenu = useCallback(
    (event: React.MouseEvent, node: Node<TerminalNodeData>) => {
      ui.closeSpaceActionMenu()
      handleNodeContextMenu(event, node)
    },
    [handleNodeContextMenu, ui],
  )

  const onSelectionContextMenu = useCallback(
    (event: React.MouseEvent, selectedNodes: Node<TerminalNodeData>[]) => {
      ui.closeSpaceActionMenu()
      handleSelectionContextMenu(event, selectedNodes)
    },
    [handleSelectionContextMenu, ui],
  )

  const openSpaceActionMenu = useCallback(
    (spaceId: string, anchor: { x: number; y: number }) => {
      ui.openSpaceActionMenu({ spaceId, x: anchor.x, y: anchor.y })
    },
    [ui],
  )

  const copySpacePath = useCallback(
    async (spaceId: string) => {
      const path = resolveSpacePath(spaceId)
      const copyPath = window.opencoveApi?.workspace?.copyPath
      if (typeof copyPath !== 'function') {
        try {
          const clipboard =
            typeof navigator === 'undefined' ? null : (navigator as Navigator).clipboard
          if (clipboard && typeof clipboard.writeText === 'function') {
            await clipboard.writeText(path)
          }
        } catch {
          // ignore clipboard failures (permissions, unavailable APIs, etc.)
        }

        return
      }

      await copyPath({ path })
    },
    [resolveSpacePath],
  )

  const openSpacePath = useCallback(
    async (spaceId: string, openerId: WorkspacePathOpenerRef) => {
      const openPath = window.opencoveApi?.workspace?.openPath
      if (typeof openPath !== 'function') {
        return
      }

      const path = resolveSpacePath(spaceId)
      // Only a custom target uses the project root ({projectRoot}) and the mount, which Main uses to
      // decide whether the Space is on this computer; built-ins are called as before.
      const mountId =
        readDocument().spaces.find(candidate => candidate.id === spaceId)?.targetMountId ?? null
      await openPath(
        openerId.startsWith('custom:')
          ? { path, openerId, projectRoot: workspacePath, mountId }
          : { path, openerId },
      )
    },
    [readDocument, resolveSpacePath, workspacePath],
  )

  const openSpaceWorktreeOperation = useCallback(
    (
      spaceId: string,
      initialViewMode: SpaceWorktreeOperationState['initialViewMode'],
      anchor: { x: number; y: number },
    ) => {
      ui.closeSpaceActionMenu()
      operations.open(spaceId, initialViewMode, anchor)
    },
    [operations, ui],
  )

  const openSpaceCreateWorktree = useCallback(
    (spaceId: string, anchor: { x: number; y: number }) => {
      openSpaceWorktreeOperation(spaceId, 'create', anchor)
    },
    [openSpaceWorktreeOperation],
  )

  const openSpaceArchive = useCallback(
    (spaceId: string, anchor: { x: number; y: number }) => {
      openSpaceWorktreeOperation(spaceId, 'archive', anchor)
    },
    [openSpaceWorktreeOperation],
  )

  const closeSpaceWorktree = operations.close
  const setSpaceWorktreeOperationPhase = operations.setPhase

  return {
    onCanvasClick,
    onPaneClick,
    onPaneContextMenu,
    onNodeContextMenu,
    onSelectionContextMenu,
    openSpaceActionMenu,
    copySpacePath,
    openSpacePath,
    openSpaceCreateWorktree,
    openSpaceArchive,
    closeSpaceWorktree,
    setSpaceWorktreeOperationPhase,
  }
}
