import React from 'react'
import type { Node } from '@xyflow/react'
import type { TerminalNodeData } from '../../../types'
import { repositionCreatedExplorerNode } from './useSpaceExplorer.materializePlacement'
import type { WorkspaceCanvasQuickPreviewState } from '../types'
import { assignNodeToSpaceAndExpand } from './useInteractions.spaceAssignment'
import {
  findBlockingOpenDocumentForMutation,
  type SpaceExplorerOpenDocumentBlock,
} from './useSpaceExplorer.guards'
// prettier-ignore
import { readImageNaturalDimensions, resolveCanvasImageMimeType, resolveFileNameFromFileUri, resolveSpaceExplorerPreviewDisplay } from './useSpaceExplorer.helpers'
import {
  useCanvasDocumentCommands,
  useCanvasUiCommands,
  useReadCanvasDocument,
  useReadCanvasUi,
} from '../../../store/canvasStoreContext'
import { resolveFlowRectPlacement, type ExplorerPlacementPx } from './useSpaceExplorer.placement'
import type {
  WorkspaceCanvasSpaceExplorerArgs,
  WorkspaceCanvasSpaceExplorerResult,
} from './useSpaceExplorer.types'
import { useWorkspaceCanvasSpaceExplorerQuickPreviewActions } from './useSpaceExplorer.quickPreviewActions'
import { resolveFilesystemApiForMount } from '../../../utils/mountAwareFilesystemApi'
import { useCanvasNodeWriter } from './useCanvasNodeWriter'
import { useWorkspaceDocumentOpening } from './useWorkspaceDocumentOpening'

export function useWorkspaceCanvasSpaceExplorer({
  workspaceId,
  canvasRef,
  reactFlow,
  nodeDragSession,
  finalizeDraggedNodeDrop,
  createDocumentNode,
  expandNode,
  createImageNode,
  standardWindowSizeBucket,
}: WorkspaceCanvasSpaceExplorerArgs): WorkspaceCanvasSpaceExplorerResult {
  const readDocument = useReadCanvasDocument()
  const { requestPersistFlush } = useCanvasDocumentCommands()
  const { updateNodes, updateCanvasDocument } = useCanvasNodeWriter()
  const openDocument = useWorkspaceDocumentOpening({
    workspaceId,
    expandNode,
    reactFlow,
    createDocumentNode,
  })
  const ui = useCanvasUiCommands()
  const readUi = useReadCanvasUi()
  // The explorer's Space, clipboard and preview are the canvas store's (#821 item 4), so the
  // commands below read them when they run and the hook renders for none of them. What stays is the
  // counter that tells a request it was replaced: a private count, not a mirror of the state.
  const transientRequestSequenceRef = React.useRef(0)
  const beginTransientRequest = React.useCallback(() => {
    const next = transientRequestSequenceRef.current + 1
    transientRequestSequenceRef.current = next
    return next
  }, [])
  const isTransientRequestCurrent = React.useCallback((sequence: number): boolean => {
    return transientRequestSequenceRef.current === sequence
  }, [])
  const readQuickPreview = React.useCallback(() => readUi().quickPreview, [readUi])

  const dismissQuickPreview = React.useCallback(() => {
    transientRequestSequenceRef.current += 1
    ui.setQuickPreview(null)
  }, [ui])

  // A Space that leaves the document closes its explorer: `CanvasEffects` watches the document and
  // calls `closeSpaceExplorer`. The store keeps the preview inside the open Space, so no effect
  // here dismisses it; only the requests still in flight are invalidated, as the commands run.
  const openSpaceExplorer = React.useCallback(
    (spaceId: string) => {
      const normalized = spaceId.trim()
      if (normalized.length === 0) {
        return
      }

      if (readUi().explorerSpaceId !== normalized) {
        transientRequestSequenceRef.current += 1
      }
      ui.openExplorer(normalized)
    },
    [readUi, ui],
  )

  const closeSpaceExplorer = React.useCallback(() => {
    transientRequestSequenceRef.current += 1
    ui.closeExplorer()
  }, [ui])

  const toggleSpaceExplorer = React.useCallback(
    (spaceId: string) => {
      const normalized = spaceId.trim()
      if (normalized.length === 0) {
        return
      }

      transientRequestSequenceRef.current += 1
      ui.toggleExplorer(normalized)
    },
    [ui],
  )

  const setExplorerClipboard = ui.setExplorerClipboard

  const findBlockingOpenDocument = React.useCallback(
    (uri: string): SpaceExplorerOpenDocumentBlock | null =>
      findBlockingOpenDocumentForMutation(readDocument().nodes, uri),
    [readDocument],
  )

  const resolveQuickPreviewState = React.useCallback(
    async (
      spaceId: string,
      uri: string,
      options?: { explorerPlacementPx?: ExplorerPlacementPx },
    ): Promise<WorkspaceCanvasQuickPreviewState | null> => {
      const normalizedUri = uri.trim()
      if (normalizedUri.length === 0) {
        return null
      }

      let parsed: URL | null = null
      try {
        parsed = new URL(normalizedUri)
      } catch {
        parsed = null
      }

      if (!parsed || parsed.protocol !== 'file:') {
        return null
      }

      const space = readDocument().spaces.find(candidate => candidate.id === spaceId) ?? null
      const spaceRect = space?.rect ?? null
      if (!space || !spaceRect) {
        return null
      }

      const { kind, naturalWidth, naturalHeight, size } = await resolveSpaceExplorerPreviewDisplay({
        uri: normalizedUri,
        mountId: space.targetMountId ?? null,
        standardWindowSizeBucket,
      })

      const placement = resolveFlowRectPlacement({
        canvasRef,
        reactFlow,
        placementPx: options?.explorerPlacementPx,
        spaceRect,
        size,
        readDocument,
      })

      return {
        spaceId,
        mountId: space.targetMountId ?? null,
        uri: normalizedUri,
        title: resolveFileNameFromFileUri(normalizedUri) ?? normalizedUri,
        kind,
        rect: placement.rect,
        createAnchor: placement.anchor,
        createPlacement: {
          targetSpaceRect: spaceRect,
          preferredDirection: placement.preferredDirection,
          avoidRects: placement.avoidRects,
        },
        naturalWidth,
        naturalHeight,
      }
    },
    [canvasRef, reactFlow, readDocument, standardWindowSizeBucket],
  )

  const materializePreviewState = React.useCallback(
    async (
      preview: WorkspaceCanvasQuickPreviewState,
      options?: {
        focusViewportOnCreate?: boolean
        isRequestCurrent?: () => boolean
        usePreviewRectAsAnchor?: boolean
      },
    ): Promise<Node<TerminalNodeData> | null> => {
      if (options?.isRequestCurrent && !options.isRequestCurrent()) {
        return null
      }

      const space =
        readDocument().spaces.find(candidate => candidate.id === preview.spaceId) ?? null
      const rect = space?.rect ?? null
      if (!space || !rect) {
        return null
      }

      if (preview.kind !== 'image') {
        return openDocument({
          uri: preview.uri,
          mountId: preview.mountId ?? null,
          spaceId: space.id,
          anchor: options?.usePreviewRectAsAnchor
            ? { x: preview.rect.x, y: preview.rect.y }
            : preview.createAnchor,
          placement: {
            ...preview.createPlacement,
            focusViewportOnCreate: options?.focusViewportOnCreate,
            sizeOverride: { width: preview.rect.width, height: preview.rect.height },
          },
          isRequestCurrent: options?.isRequestCurrent,
        })
      }

      const filesystem = resolveFilesystemApiForMount(preview.mountId)
      const workspace = window.opencoveApi?.workspace
      const mimeType = resolveCanvasImageMimeType(preview.uri)
      if (!filesystem?.readFileBytes || !workspace?.writeCanvasImage || !mimeType) {
        return null
      }

      try {
        const { bytes } = await filesystem.readFileBytes({ uri: preview.uri })
        if (options?.isRequestCurrent && !options.isRequestCurrent()) {
          return null
        }

        const assetId = crypto.randomUUID()
        const fileName = resolveFileNameFromFileUri(preview.uri)
        await workspace.writeCanvasImage({ assetId, bytes, mimeType, fileName })
        if (options?.isRequestCurrent && !options.isRequestCurrent()) {
          return null
        }

        const resolvedDimensions =
          typeof preview.naturalWidth === 'number' && typeof preview.naturalHeight === 'number'
            ? {
                naturalWidth: preview.naturalWidth,
                naturalHeight: preview.naturalHeight,
              }
            : await readImageNaturalDimensions(bytes, mimeType)
        if (options?.isRequestCurrent && !options.isRequestCurrent()) {
          return null
        }

        const creationAnchor = options?.usePreviewRectAsAnchor
          ? {
              x: preview.rect.x,
              y: preview.rect.y,
            }
          : preview.createAnchor

        const creationPlacement = {
          ...(preview.createPlacement ?? {}),
          targetSpaceRect: rect,
          focusViewportOnCreate: options?.focusViewportOnCreate,
          sizeOverride: {
            width: preview.rect.width,
            height: preview.rect.height,
          },
        }

        const created = createImageNode(
          creationAnchor,
          {
            assetId,
            mimeType,
            fileName,
            naturalWidth: resolvedDimensions.naturalWidth,
            naturalHeight: resolvedDimensions.naturalHeight,
          },
          creationPlacement,
        )

        if (!created) {
          return null
        }

        // The reposition writes the moved node to the document; the push-away below takes the
        // node from there (#725, #758), and `placed` is what this action returns.
        const placed = repositionCreatedExplorerNode({
          created,
          creationAnchor,
          creationPlacement,
          readDocument,
          updateNodes,
        })

        assignNodeToSpaceAndExpand({
          workspaceId,
          createdNodeId: created.id,
          targetSpaceId: space.id,
          updateCanvasDocument,
        })

        requestPersistFlush()
        return placed
      } catch {
        return null
      }
    },
    [
      workspaceId,
      openDocument,
      createImageNode,
      readDocument,
      requestPersistFlush,
      updateNodes,
      updateCanvasDocument,
    ],
  )

  const { previewFileInSpace, openFileInSpace, materializeQuickPreview, beginQuickPreviewDrag } =
    useWorkspaceCanvasSpaceExplorerQuickPreviewActions({
      beginTransientRequest,
      isTransientRequestCurrent,
      resolveQuickPreviewState,
      materializePreviewState,
      readQuickPreview,
      setQuickPreview: ui.setQuickPreview,
      reactFlow,
      nodeDragSession,
      finalizeDraggedNodeDrop,
    })

  return {
    openSpaceExplorer,
    closeSpaceExplorer,
    toggleSpaceExplorer,
    setExplorerClipboard,
    findBlockingOpenDocument,
    previewFileInSpace,
    openFileInSpace,
    dismissQuickPreview,
    materializeQuickPreview,
    beginQuickPreviewDrag,
  }
}
