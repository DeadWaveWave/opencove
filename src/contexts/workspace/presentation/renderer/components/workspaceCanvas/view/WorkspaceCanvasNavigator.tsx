import React from 'react'
import { createPortal } from 'react-dom'
import { classNames } from '@app/renderer/components/ui/classNames'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import { MapIcon } from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import { useShellSlot } from '@app/renderer/shell/shellSlots'
import { useCanvasDocument, useCanvasDocumentCommands } from '../../../store/canvasStoreContext'
import type { WorkspaceDocument } from '../../../store/workspaceDocument'
import { WorkspaceCanvasControls } from './WorkspaceCanvasControls'
import { WorkspaceCanvasMap } from './WorkspaceCanvasMap'

const selectIsMinimapVisible = (document: WorkspaceDocument) => document.isMinimapVisible

/**
 * Where the camera is and how close: the map over one row of controls. It sits in the sidebar, or
 * floats in the bottom right corner while the shell has no place for it.
 *
 * Whether the map shows is a field of the document, so the navigator subscribes to it and writes
 * it through the command bound to this canvas's workspace (S9 of #647): the canvas takes neither
 * the flag nor a callback from the shell.
 */
export function WorkspaceCanvasNavigator({
  hasWindows,
  filter,
}: {
  /** An empty canvas has nothing to map. */
  hasWindows: boolean
  /** The label colour filter, shown only while labels are in use. */
  filter?: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  const slot = useShellSlot('canvas-navigator')
  const isMinimapVisible = useCanvasDocument(selectIsMinimapVisible)
  const { setMinimapVisible } = useCanvasDocumentCommands()

  const navigator = (
    <div
      className={classNames(
        'workspace-canvas-navigator workspace-canvas__minimap-dock',
        slot ? 'workspace-canvas-navigator--docked' : 'workspace-canvas-slab',
      )}
      role="group"
      aria-label={t('canvasNavigator.label')}
      data-testid="workspace-canvas-navigator"
    >
      {isMinimapVisible && hasWindows ? <WorkspaceCanvasMap /> : null}
      <div className="workspace-canvas-navigator__row">
        <WorkspaceCanvasControls />
        <span className="workspace-canvas-navigator__spacer" />
        {filter}
        <IconButton
          label={
            isMinimapVisible ? t('workspaceCanvas.hideMinimap') : t('workspaceCanvas.showMinimap')
          }
          className="workspace-canvas-navigator__button"
          data-testid="workspace-minimap-toggle"
          aria-pressed={isMinimapVisible}
          disabled={!hasWindows}
          onClick={() => setMinimapVisible(!isMinimapVisible)}
        >
          <MapIcon />
        </IconButton>
      </div>
    </div>
  )
  return slot ? createPortal(navigator, slot) : navigator
}
