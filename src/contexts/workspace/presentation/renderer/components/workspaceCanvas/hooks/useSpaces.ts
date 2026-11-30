import { useCallback } from 'react'
import type { Node, ReactFlowInstance } from '@xyflow/react'
import type {
  FocusNodeTargetZoom,
  StandardWindowSizeBucket,
} from '@contexts/settings/domain/agentSettings'
import type { TerminalNodeData } from '../../../types'
import type { ShowWorkspaceCanvasMessage } from '../types'
import type { LabelColor } from '@shared/types/labelColor'
import type { CanvasLod } from '../view/canvasLod'
import { useWorkspaceCanvasCreateSpace } from './useSpaces.createSpace'
import { useWorkspaceCanvasCreateChildSpace } from './useSpaces.createChildSpace'
import { useWorkspaceCanvasSpaceFocus } from './useSpaces.focus'
import {
  useCanvasDocumentCommands,
  useCanvasUiCommands,
  useReadCanvasDocument,
  useReadCanvasUi,
} from '../../../store/canvasStoreContext'

interface UseWorkspaceCanvasSpacesParams {
  workspaceId: string
  activeSpaceId: string | null
  workspacePath: string
  focusNodeTargetZoom: FocusNodeTargetZoom
  standardWindowSizeBucket: StandardWindowSizeBucket
  reactFlow: ReactFlowInstance<Node<TerminalNodeData>>
  onShowMessage?: ShowWorkspaceCanvasMessage
}

export function useWorkspaceCanvasSpaces({
  workspaceId,
  activeSpaceId,
  workspacePath,
  focusNodeTargetZoom,
  standardWindowSizeBucket,
  reactFlow,
  onShowMessage,
}: UseWorkspaceCanvasSpacesParams): {
  activateSpaceTitle: (spaceId: string, lod: CanvasLod) => void
  commitSpaceRename: (spaceId: string) => void
  setSpaceLabelColor: (spaceId: string, labelColor: LabelColor | null) => void
  createSpaceFromSelectedNodes: () => void
  createSpaceFromNodeDirectory: (nodeId: string) => void
  createChildSpaceInParent: (
    parentSpaceId: string,
    options?: { anchor?: { x: number; y: number } | null; nodeIds?: readonly string[] },
  ) => string | null
  createEmptySpaceAtPoint: (point: { x: number; y: number }) => Promise<void>
  confirmSpaceTargetMountPicker: () => void
  cancelSpaceTargetMountPicker: () => void
  activateSpace: (spaceId: string) => void
  activateAllSpaces: () => void
  setActiveSpaceIdFromNodeNavigation: (spaceId: string | null) => void
  focusSpaceInViewport: (spaceId: string) => boolean
  focusAllInViewport: () => void
} {
  const ui = useCanvasUiCommands()
  const readUi = useReadCanvasUi()
  const documentCommands = useCanvasDocumentCommands()
  const readDocument = useReadCanvasDocument()

  const { createChildSpaceInParent } = useWorkspaceCanvasCreateChildSpace({
    workspacePath,
    onShowMessage,
  })

  const {
    createSpaceFromSelectedNodes,
    createSpaceFromNodeDirectory,
    createSpaceWithTargetMount,
    createEmptySpaceAtPoint: createEmptySpaceAtPointInternal,
  } = useWorkspaceCanvasCreateSpace({
    workspaceId,
    workspacePath,
    standardWindowSizeBucket,
    reactFlow,
    onShowMessage,
    createChildSpaceInParent,
  })

  const startSpaceRename = useCallback(
    (spaceId: string) => {
      const space = readDocument().spaces.find(item => item.id === spaceId)
      if (!space) {
        return
      }

      ui.startSpaceRename(space.id, space.name)
    },
    [readDocument, ui],
  )

  const commitSpaceRename = useCallback(
    (spaceId: string) => {
      const rename = readUi().spaceRename
      if (!rename || rename.spaceId !== spaceId) {
        return
      }

      const normalizedName = rename.draft.trim()
      if (normalizedName.length === 0) {
        ui.cancelSpaceRename()
        return
      }

      documentCommands.updateSpaces(currentSpaces =>
        currentSpaces.map(space =>
          space.id === spaceId
            ? {
                ...space,
                name: normalizedName,
              }
            : space,
        ),
      )
      ui.cancelSpaceRename()
    },
    [documentCommands, readUi, ui],
  )

  const setSpaceLabelColor = useCallback(
    (spaceId: string, labelColor: LabelColor | null) => {
      documentCommands.updateSpaces(
        currentSpaces =>
          currentSpaces.map(space =>
            space.id === spaceId
              ? {
                  ...space,
                  labelColor,
                }
              : space,
          ),
        { flush: true },
      )
    },
    [documentCommands],
  )

  const cancelSpaceTargetMountPicker = useCallback(() => {
    ui.closeDialog('spaceTargetMountPicker')
  }, [ui])

  const confirmSpaceTargetMountPicker = useCallback(() => {
    const picker = readUi().spaceTargetMountPicker
    if (!picker) {
      return
    }

    const selectedMount =
      picker.mounts.find(mount => mount.mountId === picker.selectedMountId) ?? null

    createSpaceWithTargetMount({
      nodeIds: picker.nodeIds,
      rect: picker.rect,
      targetMountId: picker.selectedMountId,
      directoryPath: selectedMount?.rootPath ?? '',
    })
    ui.closeDialog('spaceTargetMountPicker')
  }, [createSpaceWithTargetMount, readUi, ui])

  const {
    activateSpace,
    activateAllSpaces,
    setActiveSpaceIdFromNodeNavigation,
    focusSpaceInViewport,
    focusAllInViewport,
  } = useWorkspaceCanvasSpaceFocus({
    workspaceId,
    activeSpaceId,
    focusNodeTargetZoom,
    reactFlow,
  })

  const createEmptySpaceAtPoint = useCallback(
    async (point: { x: number; y: number }) => {
      const createdSpaceId = await createEmptySpaceAtPointInternal(point)
      if (!createdSpaceId) {
        return
      }

      const schedule =
        typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
          ? window.requestAnimationFrame.bind(window)
          : (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0)

      schedule(() => {
        focusSpaceInViewport(createdSpaceId)
      })
    },
    [createEmptySpaceAtPointInternal, focusSpaceInViewport],
  )

  // Far away a Space title is a way in, like a far tile: it focuses its Space. Up close, where the
  // Space can be read, it is the name and renames it.
  const activateSpaceTitle = useCallback(
    (spaceId: string, lod: CanvasLod) => {
      if (lod === 'far') {
        focusSpaceInViewport(spaceId)
        return
      }
      startSpaceRename(spaceId)
    },
    [focusSpaceInViewport, startSpaceRename],
  )

  return {
    activateSpaceTitle,
    commitSpaceRename,
    setSpaceLabelColor,
    createSpaceFromSelectedNodes,
    createSpaceFromNodeDirectory,
    createChildSpaceInParent,
    createEmptySpaceAtPoint,
    confirmSpaceTargetMountPicker,
    cancelSpaceTargetMountPicker,
    activateSpace,
    activateAllSpaces,
    setActiveSpaceIdFromNodeNavigation,
    focusSpaceInViewport,
    focusAllInViewport,
  }
}
