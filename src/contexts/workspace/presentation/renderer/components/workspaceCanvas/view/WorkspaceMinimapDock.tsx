import React from 'react'
import { MiniMap, useReactFlow, type Edge, type Node, type XYPosition } from '@xyflow/react'
import { useTranslation } from '@app/renderer/i18n'
import { MapIcon } from '@app/renderer/components/ui/pixelIcons'
import type { TerminalNodeData } from '../../../types'
import { useCanvasDocument, useCanvasDocumentCommands } from '../../../store/canvasStoreContext'
import type { WorkspaceDocument } from '../../../store/workspaceDocument'
import { centerFlowPositionInViewportPreservingZoom } from '../helpers'
import { resolveWorkspaceMinimapNodeColor } from '../minimap'

const selectIsMinimapVisible = (document: WorkspaceDocument) => document.isMinimapVisible

/**
 * The minimap and its toggle. The flag is a field of the document, so the dock subscribes to it
 * and writes it through the command bound to this canvas's workspace (S9 of #647): the canvas
 * takes neither the flag nor a callback from the shell.
 */
export function WorkspaceMinimapDock(): React.JSX.Element {
  const { t } = useTranslation()
  const isMinimapVisible = useCanvasDocument(selectIsMinimapVisible)
  const { setMinimapVisible } = useCanvasDocumentCommands()
  const reactFlow = useReactFlow<Node<TerminalNodeData>, Edge>()

  const handleMinimapClick = React.useCallback(
    (event: React.MouseEvent<Element>, position: XYPosition) => {
      if (event.detail !== 2) {
        return
      }

      event.preventDefault()
      event.stopPropagation()

      centerFlowPositionInViewportPreservingZoom(reactFlow, position, { duration: 180 })
    },
    [reactFlow],
  )

  return (
    <div
      className={`workspace-canvas__minimap-dock${isMinimapVisible ? ' workspace-canvas__minimap-dock--expanded' : ''}`}
    >
      {isMinimapVisible ? (
        <MiniMap
          className="workspace-canvas__minimap"
          pannable
          zoomable
          onClick={handleMinimapClick}
          nodeColor={resolveWorkspaceMinimapNodeColor}
          nodeBorderRadius={6}
          maskColor="var(--cove-canvas-minimap-mask-surface)"
        />
      ) : null}

      <button
        type="button"
        className="workspace-canvas__minimap-toggle"
        data-testid="workspace-minimap-toggle"
        aria-label={
          isMinimapVisible ? t('workspaceCanvas.hideMinimap') : t('workspaceCanvas.showMinimap')
        }
        title={
          isMinimapVisible ? t('workspaceCanvas.hideMinimap') : t('workspaceCanvas.showMinimap')
        }
        onClick={event => {
          event.stopPropagation()
          setMinimapVisible(!isMinimapVisible)
        }}
      >
        <MapIcon />
      </button>
    </div>
  )
}
