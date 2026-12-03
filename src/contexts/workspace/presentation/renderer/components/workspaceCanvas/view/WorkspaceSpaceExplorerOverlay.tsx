import React from 'react'
import { useStore } from '@xyflow/react'
import { useTranslation } from '@app/renderer/i18n'
import { toFileUri } from '@contexts/filesystem/domain'
import type { ResolveMountTargetResult } from '@shared/contracts/dto'
import type { ShowWorkspaceCanvasMessage, WorkspaceCanvasProps } from '../types'
import type { SpaceExplorerOpenDocumentBlock } from '../hooks/useSpaceExplorer.guards'
import { useCanvasDocumentCommands } from '../../../store/canvasStoreContext'
import { useExplorerMountBinding } from '../hooks/useExplorerMountBinding'
import {
  describeExplorerReadError,
  type ExplorerReadError,
} from './WorkspaceDirectoryBrowser.errors'
import { selectViewportTransform } from './WorkspaceSpaceExplorerOverlay.helpers'
import {
  resolveExplorerAutoPreferredWidth,
  resolveExplorerDefaultOffset,
  resolveExplorerWindowPlacement,
  type SpaceExplorerWindowOffset,
  type SpaceExplorerViewportBounds,
} from './WorkspaceSpaceExplorerOverlay.layout'
import type { SpaceExplorerClipboardItem } from './WorkspaceSpaceExplorerOverlay.operations'
import { WorkspaceSpaceExplorerOverlayBody } from './WorkspaceSpaceExplorerOverlayBody'
import { NodeResizeHandles } from '../../shared/NodeResizeHandles'
import { useExplorerWindowResize } from './useExplorerWindowResize'
import type { Size, WorkspaceSpaceState } from '../../../types'
import { WorkspaceDocumentNavigationContext } from '../WorkspaceDocumentNavigationContext'

export function WorkspaceSpaceExplorerOverlay({
  workspaceId,
  workspacePath,
  space,
  spaceId,
  spaceName,
  targetMountId,
  directoryPath,
  rect,
  agentSettings,
  explorerClipboard,
  setExplorerClipboard,
  findBlockingOpenDocument,
  onShowMessage,
  onClose,
  onPreviewFile,
  onOpenFile,
  onDismissQuickPreview,
}: {
  workspaceId: string
  workspacePath: string
  /** The Space as the document holds it; its mount binding is resolved when the explorer opens. */
  space: WorkspaceSpaceState
  spaceId: string
  spaceName: string
  targetMountId: string | null
  directoryPath: string
  rect: { x: number; y: number; width: number; height: number }
  agentSettings: WorkspaceCanvasProps['agentSettings']
  explorerClipboard: SpaceExplorerClipboardItem | null
  setExplorerClipboard: (next: SpaceExplorerClipboardItem | null) => void
  findBlockingOpenDocument: (uri: string) => SpaceExplorerOpenDocumentBlock | null
  onShowMessage?: ShowWorkspaceCanvasMessage
  onClose: () => void
  onPreviewFile: (
    uri: string,
    options?: {
      explorerPlacementPx?: { left: number; top: number; width: number; height: number }
    },
  ) => void
  onOpenFile: (
    uri: string,
    options?: {
      explorerPlacementPx?: { left: number; top: number; width: number; height: number }
    },
  ) => void
  onDismissQuickPreview: () => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const directoryTarget = React.useContext(WorkspaceDocumentNavigationContext)?.directoryTarget
  const requestedDirectory =
    directoryTarget?.spaceId === spaceId && directoryTarget.mountId === targetMountId
      ? directoryTarget
      : null
  const [translateX, translateY, zoom] = useStore(selectViewportTransform)
  const viewportWidth = useStore(state => state.width)
  const viewportHeight = useStore(state => state.height)
  const viewportZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1
  const containerRef = React.useRef<HTMLElement | null>(null)
  const createInputRef = React.useRef<HTMLInputElement | null>(null)
  const renameInputRef = React.useRef<HTMLInputElement | null>(null)
  const dragStartRef = React.useRef<{
    startX: number
    startY: number
    startOffset: SpaceExplorerWindowOffset
    zoom: number
  } | null>(null)
  const dragCleanupRef = React.useRef<(() => void) | null>(null)
  const [manualSize, setManualSize] = React.useState<Size | null>(null)
  const [manualOffset, setManualOffset] = React.useState<SpaceExplorerWindowOffset | null>(null)

  const trimmedDirectoryPath = directoryPath.trim()
  const directoryRootUri = React.useMemo(
    () => (trimmedDirectoryPath.length > 0 ? toFileUri(trimmedDirectoryPath) : null),
    [trimmedDirectoryPath],
  )
  const [resolvedMountRootUri, setResolvedMountRootUri] = React.useState<string | null>(null)
  const [rootResolveError, setRootResolveError] = React.useState<ExplorerReadError | null>(null)
  const documentCommands = useCanvasDocumentCommands()
  const commitSpaceRepair = React.useCallback(
    (recipe: (spaces: WorkspaceSpaceState[]) => WorkspaceSpaceState[]) =>
      documentCommands.updateSpaces(recipe, { flush: true }),
    [documentCommands],
  )
  const { binding, rebind } = useExplorerMountBinding({
    workspaceId,
    workspacePath,
    space,
    commitSpaceRepair,
  })
  const resolvedMountId = binding.status === 'ready' ? binding.mountId : null
  const remoteMount = binding.status === 'ready' ? binding.remoteMount : false

  React.useEffect(() => {
    setManualSize(null)
    setManualOffset(null)
  }, [spaceId])

  React.useEffect(() => {
    setResolvedMountRootUri(null)
    setRootResolveError(null)

    if (!resolvedMountId || directoryRootUri) {
      return
    }

    const controlSurfaceInvoke = (
      window as unknown as { opencoveApi?: { controlSurface?: { invoke?: unknown } } }
    ).opencoveApi?.controlSurface?.invoke

    if (typeof controlSurfaceInvoke !== 'function') {
      setResolvedMountRootUri(null)
      setRootResolveError({ message: t('documentNode.filesystemUnavailable'), kind: 'retry' })
      return
    }

    let cancelled = false

    void (async () => {
      try {
        const result = await window.opencoveApi.controlSurface.invoke<ResolveMountTargetResult>({
          kind: 'query',
          id: 'mountTarget.resolve',
          payload: { mountId: resolvedMountId },
        })

        if (cancelled) {
          return
        }

        if (!result) {
          setResolvedMountRootUri(null)
          setRootResolveError({ message: t('documentNode.filesystemUnavailable'), kind: 'retry' })
          return
        }

        setResolvedMountRootUri(result.rootUri)
      } catch (error) {
        if (cancelled) {
          return
        }

        setResolvedMountRootUri(null)
        setRootResolveError(describeExplorerReadError(error, { remoteMount, t }))
      }
    })()

    return () => {
      cancelled = true
    }
  }, [directoryRootUri, remoteMount, resolvedMountId, t])

  const isResolvingMountRoot =
    !!resolvedMountId &&
    !directoryRootUri &&
    resolvedMountRootUri === null &&
    rootResolveError === null
  const rootUri =
    binding.status === 'resolving' || isResolvingMountRoot
      ? null
      : (directoryRootUri ?? resolvedMountRootUri)
  const mountIdForFilesystem = resolvedMountId
  const viewportBounds = React.useMemo<SpaceExplorerViewportBounds | null>(() => {
    if (
      !Number.isFinite(viewportWidth) ||
      !Number.isFinite(viewportHeight) ||
      viewportWidth <= 0 ||
      viewportHeight <= 0
    ) {
      return null
    }

    return {
      width: viewportWidth,
      height: viewportHeight,
      translateX,
      translateY,
      zoom: viewportZoom,
    }
  }, [translateX, translateY, viewportHeight, viewportWidth, viewportZoom])

  const placement = React.useMemo(() => {
    return resolveExplorerWindowPlacement({
      spaceRect: rect,
      preferredWidth:
        manualSize?.width ??
        resolveExplorerAutoPreferredWidth(
          agentSettings.standardWindowSizeBucket,
          agentSettings.defaultProvider,
        ),
      preferredHeight: manualSize?.height ?? Math.max(0, Math.floor(rect.height - 64)),
      preferredOffset: manualOffset ?? resolveExplorerDefaultOffset(),
      viewport: viewportBounds,
    })
  }, [
    agentSettings.defaultProvider,
    agentSettings.standardWindowSizeBucket,
    manualOffset,
    manualSize,
    rect,
    viewportBounds,
  ])

  const stopWindowDrag = React.useCallback(() => {
    dragStartRef.current = null
    dragCleanupRef.current?.()
    dragCleanupRef.current = null
  }, [])

  React.useEffect(() => {
    return () => {
      stopWindowDrag()
    }
  }, [stopWindowDrag])

  React.useEffect(() => {
    const handle = window.setTimeout(() => {
      containerRef.current?.focus({ preventScroll: true })
    }, 0)

    return () => {
      window.clearTimeout(handle)
    }
  }, [])

  const resolveExplorerPlacementPx = React.useCallback(() => {
    const element = containerRef.current
    const canvas = element?.closest('.workspace-canvas') as HTMLElement | null
    if (!element || !canvas) {
      return undefined
    }

    const elementRect = element.getBoundingClientRect()
    const canvasRect = canvas.getBoundingClientRect()
    if (
      elementRect.width <= 0 ||
      elementRect.height <= 0 ||
      !Number.isFinite(elementRect.left) ||
      !Number.isFinite(elementRect.top)
    ) {
      return undefined
    }

    return {
      left: Math.round(elementRect.left - canvasRect.left),
      top: Math.round(elementRect.top - canvasRect.top),
      width: Math.round(elementRect.width),
      height: Math.round(elementRect.height),
    }
  }, [])

  const handleOpenFile = React.useCallback(
    (uri: string) => {
      onOpenFile(uri, {
        explorerPlacementPx: resolveExplorerPlacementPx(),
      })
    },
    [onOpenFile, resolveExplorerPlacementPx],
  )

  const handlePreviewFile = React.useCallback(
    (uri: string) => {
      onPreviewFile(uri, {
        explorerPlacementPx: resolveExplorerPlacementPx(),
      })
    },
    [onPreviewFile, resolveExplorerPlacementPx],
  )

  const handleWindowDragStart = React.useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) {
        return
      }

      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('button, input, textarea, select, .nodrag')) {
        return
      }

      event.preventDefault()
      event.stopPropagation()
      containerRef.current?.focus({ preventScroll: true })
      stopWindowDrag()

      const startOffset = placement.offset
      dragStartRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        startOffset,
        zoom: viewportZoom,
      }

      const handleMove = (moveEvent: PointerEvent) => {
        const dragStart = dragStartRef.current
        if (!dragStart) {
          return
        }

        moveEvent.preventDefault()
        const nextOffset = {
          x: dragStart.startOffset.x + (moveEvent.clientX - dragStart.startX) / dragStart.zoom,
          y: dragStart.startOffset.y + (moveEvent.clientY - dragStart.startY) / dragStart.zoom,
        }
        const clampedPlacement = resolveExplorerWindowPlacement({
          spaceRect: rect,
          preferredWidth: placement.width,
          preferredHeight: placement.height,
          preferredOffset: nextOffset,
          viewport: viewportBounds,
        })
        setManualOffset(clampedPlacement.offset)
      }

      const handleEnd = () => {
        stopWindowDrag()
      }

      window.addEventListener('pointermove', handleMove, true)
      window.addEventListener('pointerup', handleEnd, true)
      window.addEventListener('pointercancel', handleEnd, true)
      dragCleanupRef.current = () => {
        window.removeEventListener('pointermove', handleMove, true)
        window.removeEventListener('pointerup', handleEnd, true)
        window.removeEventListener('pointercancel', handleEnd, true)
      }
    },
    [
      placement.height,
      placement.offset,
      placement.width,
      rect,
      stopWindowDrag,
      viewportBounds,
      viewportZoom,
    ],
  )

  const handleResizePointerDown = useExplorerWindowResize({
    placement,
    zoom: viewportZoom,
    containerRef,
    onResize: frame => {
      setManualSize(frame.size)
      setManualOffset(frame.position)
    },
  })

  if (placement.width <= 0 || placement.height <= 0) {
    return null
  }

  const screenLeft = Math.round(placement.left * viewportZoom + translateX)
  const screenTop = Math.round(placement.top * viewportZoom + translateY)

  return (
    <section
      ref={containerRef}
      className="workspace-space-explorer workspace-space-explorer--node"
      data-cove-part="window"
      data-cove-kind="explorer"
      data-testid="workspace-space-explorer"
      tabIndex={0}
      style={{
        width: placement.width,
        height: placement.height,
        transform: `translate3d(${screenLeft}px, ${screenTop}px, 0) scale(${viewportZoom})`,
      }}
      onPointerDown={event => {
        event.stopPropagation()
        containerRef.current?.focus({ preventScroll: true })
      }}
      onClick={event => {
        event.stopPropagation()
      }}
      onWheelCapture={event => {
        event.stopPropagation()
      }}
    >
      <WorkspaceSpaceExplorerOverlayBody
        key={`${spaceId}:${mountIdForFilesystem ?? 'local'}:${rootUri ?? ''}`}
        spaceName={spaceName}
        spaceId={spaceId}
        rootUri={rootUri}
        requestedDirectory={requestedDirectory}
        mountId={mountIdForFilesystem}
        remoteMount={remoteMount}
        onRebind={rebind}
        rootResolveError={rootResolveError}
        explorerClipboard={explorerClipboard}
        setExplorerClipboard={setExplorerClipboard}
        findBlockingOpenDocument={findBlockingOpenDocument}
        onClose={onClose}
        onShowMessage={onShowMessage}
        createInputRef={createInputRef}
        renameInputRef={renameInputRef}
        containerRef={containerRef}
        onWindowDragStart={handleWindowDragStart}
        onPreviewFile={handlePreviewFile}
        onOpenFile={handleOpenFile}
        onDismissQuickPreview={onDismissQuickPreview}
      />

      <NodeResizeHandles
        classNamePrefix="task-node"
        testIdPrefix="workspace-space-explorer-resizer"
        handleResizePointerDown={handleResizePointerDown}
      />
    </section>
  )
}
