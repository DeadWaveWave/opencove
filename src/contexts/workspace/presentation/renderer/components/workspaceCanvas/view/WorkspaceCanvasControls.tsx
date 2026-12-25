import { memo } from 'react'
import { useReactFlow, useStore, type Node, type ReactFlowState } from '@xyflow/react'
import { useAppState } from '@app/renderer/appStatePort/appStatePort'
import { Button } from '@app/renderer/components/ui/Button'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import { Tooltip } from '@app/renderer/components/ui/Tooltip'
import { MaximizeIcon, MinusIcon, PlusIcon } from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import type { TerminalNodeData } from '../../../types'
import { useCanvasCamera } from '../canvasCamera'
import { useCanvasCommands } from '../canvasCommands.context'
import { resolveWorkspaceCanvasAnimationDuration } from '../helpers'
import { useCanvasMenuShortcuts } from './useCanvasMenuShortcuts'
import { WorkspaceCanvasToolTip } from './WorkspaceCanvasToolTip'

const ZOOM_STEP = 1.2
const CAMERA_MS = 220

const selectPercent = (state: ReactFlowState) => Math.round(state.transform[2] * 100)
const selectAtMinZoom = (state: ReactFlowState) => state.transform[2] <= state.minZoom
const selectAtMaxZoom = (state: ReactFlowState) => state.transform[2] >= state.maxZoom

/** The only control that follows each zoom step. */
const ZoomPercentage = memo(function ZoomPercentage({
  onReset,
}: {
  onReset: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const percent = useStore(selectPercent)
  return (
    <Tooltip content={t('canvasNavigator.resetZoom')}>
      <Button
        variant="ghost"
        size="sm"
        className="workspace-canvas-navigator__zoom"
        data-testid="workspace-canvas-hud-zoom"
        aria-label={t('canvasNavigator.zoom', { percent })}
        onClick={onReset}
      >
        {percent}%
      </Button>
    </Tooltip>
  )
})

/** Zoom out, the zoom itself (press for 100%), zoom in, and fit, which goes back the second time. */
export function WorkspaceCanvasControls(): React.JSX.Element {
  const { t } = useTranslation()
  const { zoomToFit } = useCanvasCommands().camera
  const shortcuts = useCanvasMenuShortcuts(useAppState(state => state.agentSettings.keybindings))
  const reactFlow = useReactFlow<Node<TerminalNodeData>>()
  const camera = useCanvasCamera(reactFlow)
  const atMinZoom = useStore(selectAtMinZoom)
  const atMaxZoom = useStore(selectAtMaxZoom)
  return (
    <div className="workspace-canvas-navigator__zoom-controls">
      <IconButton
        label={t('canvasNavigator.zoomOut')}
        className="workspace-canvas-navigator__button react-flow__controls-zoomout"
        disabled={atMinZoom}
        onClick={() => void camera.zoomTo(reactFlow.getZoom() / ZOOM_STEP)}
      >
        <MinusIcon />
      </IconButton>
      <ZoomPercentage
        onReset={() =>
          void camera.zoomTo(1, { duration: resolveWorkspaceCanvasAnimationDuration(CAMERA_MS) })
        }
      />
      <IconButton
        label={t('canvasNavigator.zoomIn')}
        className="workspace-canvas-navigator__button react-flow__controls-zoomin"
        disabled={atMaxZoom}
        onClick={() => void camera.zoomTo(reactFlow.getZoom() * ZOOM_STEP)}
      >
        <PlusIcon />
      </IconButton>
      <IconButton
        label={t('canvasNavigator.zoomToFit')}
        title={
          <WorkspaceCanvasToolTip
            name={t('canvasNavigator.zoomToFit')}
            shortcut={shortcuts.zoomToFit}
            hint={t('canvasNavigator.zoomToFitHint')}
          />
        }
        aria-keyshortcuts={shortcuts.zoomToFit?.ariaKeyShortcuts}
        className="workspace-canvas-navigator__button react-flow__controls-fitview"
        onClick={event => {
          // A double-click is one press; its second half would go back at once.
          if (event.detail < 2) {
            zoomToFit()
          }
        }}
      >
        <MaximizeIcon />
      </IconButton>
    </div>
  )
}
