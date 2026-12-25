import React from 'react'
import {
  isWorkspaceSpacePinned,
  orderRootSpaces,
} from '@contexts/workspace/domain/workspaceSpacePinning'
import type { WorkspaceSpaceState } from '../../../types'
import { useCanvasUiCommands } from '../../../store/canvasStoreContext'
import { useCanvasCommands } from '../canvasCommands.context'
import { WorkspaceSpaceSwitcher } from './WorkspaceSpaceSwitcher'

/** The pinned Spaces, at the top left of the canvas. */
export function WorkspaceCanvasTopOverlays({
  spaces,
}: {
  spaces: WorkspaceSpaceState[]
}): React.JSX.Element {
  const ui = useCanvasUiCommands()
  const { activate, activateAll, openContextMenu } = useCanvasCommands().spaces
  const pinnedSpaces = React.useMemo(
    () => orderRootSpaces(spaces).filter(isWorkspaceSpacePinned),
    [spaces],
  )
  return (
    <div className="workspace-canvas__top-overlays">
      <WorkspaceSpaceSwitcher
        spaces={pinnedSpaces}
        activateSpace={activate}
        activateAllSpaces={activateAll}
        onOpenSpaceContextMenu={(spaceId, anchor) => {
          ui.closeMenus()
          openContextMenu?.(spaceId, anchor)
        }}
      />
    </div>
  )
}
