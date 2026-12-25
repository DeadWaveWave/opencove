import React from 'react'
import type { Node } from '@xyflow/react'
import { Button } from '@app/renderer/components/ui/Button'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import {
  CloseIcon,
  FocusIcon,
  GridIcon,
  TagIcon,
  TrashIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { ViewportMenuSurface } from '@app/renderer/components/ViewportMenuSurface'
import { useTranslation } from '@app/renderer/i18n'
import type { TerminalNodeData, WorkspaceSpaceState } from '../../../types'
import type { CanvasSelectionState } from '../../../store/canvasStore.selection'
import { useCanvasSelection } from '../../../store/canvasStoreContext'
import { collectSelectedWindowIds } from '../../../utils/selectedWindows'
import { useCanvasCommands } from '../canvasCommands.context'
import { MessageSelectedAgents } from '../glance/MessageSelectedAgents'
import { WorkspaceLabelColorChoices } from './WorkspaceLabelColorChoices'

const selectSelection = (selection: CanvasSelectionState) => selection

/**
 * What the person can do with the windows and the Spaces they have selected. A single window has
 * its header for that, so the bar is there once the selection stands for several windows.
 */
export function WorkspaceSelectionBar({
  nodes,
  spaces,
}: {
  nodes: readonly Node<TerminalNodeData>[]
  spaces: WorkspaceSpaceState[]
}): React.JSX.Element | null {
  const { nodeIds, spaceIds } = useCanvasSelection(selectSelection)
  const windowIds = React.useMemo(
    () => collectSelectedWindowIds({ nodeIds, spaceIds }, spaces),
    [nodeIds, spaceIds, spaces],
  )
  return windowIds.size > 1 ? (
    <SelectionActions windowCount={nodeIds.length} spaceCount={spaceIds.length}>
      <MessageSelectedAgents nodes={nodes} windowIds={windowIds} />
    </SelectionActions>
  ) : null
}

function SelectionActions({
  windowCount,
  spaceCount,
  children,
}: {
  windowCount: number
  spaceCount: number
  children: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  const { arrange, selection, spaces } = useCanvasCommands()
  const colorRef = React.useRef<HTMLButtonElement | null>(null)
  const [colorAnchor, setColorAnchor] = React.useState<{ x: number; y: number } | null>(null)
  const hasSpaces = spaceCount > 0

  return (
    <div
      className="workspace-selection-bar workspace-canvas-slab"
      role="toolbar"
      aria-label={t('selectionBar.label')}
      data-testid="workspace-selection-bar"
    >
      <span className="workspace-selection-bar__count" role="status">
        {[
          hasSpaces ? t('selectionBar.spaces', { count: spaceCount }) : null,
          windowCount > 0 ? t('selectionBar.windows', { count: windowCount }) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
      {children}
      <Button
        variant="ghost"
        size="sm"
        data-testid="workspace-selection-bar-arrange"
        onClick={() => arrange.selection()}
      >
        <GridIcon />
        {t('selectionBar.arrange')}
      </Button>
      <Button
        ref={colorRef}
        variant="ghost"
        size="sm"
        data-testid="workspace-selection-bar-color"
        aria-haspopup="menu"
        aria-expanded={colorAnchor !== null}
        onClick={event => {
          const rect = event.currentTarget.getBoundingClientRect()
          setColorAnchor(colorAnchor ? null : { x: rect.left, y: rect.top - 6 })
        }}
      >
        <TagIcon />
        {t('selectionBar.color')}
      </Button>
      {/* A Space is made of windows, and it is archived, not closed: a decision about its branch. */}
      {hasSpaces ? null : (
        <Button
          variant="ghost"
          size="sm"
          data-testid="workspace-selection-bar-create-space"
          onClick={() => spaces.createFromSelection()}
        >
          <FocusIcon />
          {t('selectionBar.createSpace')}
        </Button>
      )}
      {hasSpaces ? null : (
        <Button
          variant="ghost"
          size="sm"
          data-testid="workspace-selection-bar-close"
          onClick={() => selection.requestClose()}
        >
          <TrashIcon />
          {t('selectionBar.close')}
        </Button>
      )}
      <span className="workspace-selection-bar__divider" aria-hidden="true" />
      <IconButton
        label={t('workspaceContextMenu.clearSelection')}
        data-testid="workspace-selection-bar-clear"
        onClick={() => selection.clear()}
      >
        <CloseIcon />
      </IconButton>
      {colorAnchor ? (
        <ViewportMenuSurface
          open
          mobileTitle={t('labelColors.title')}
          aria-label={t('labelColors.title')}
          className="workspace-context-menu"
          data-testid="workspace-selection-bar-color-menu"
          placement={{
            type: 'point',
            point: colorAnchor,
            estimatedSize: { width: 188, height: 150 },
            alignY: 'end',
          }}
          onDismiss={() => setColorAnchor(null)}
          dismissOnEscape
          dismissOnPointerDownOutside
          dismissIgnoreRefs={[colorRef]}
        >
          <WorkspaceLabelColorChoices
            canInherit={!hasSpaces}
            onChoose={override => {
              selection.setLabelColorOverride(override)
              setColorAnchor(null)
            }}
          />
        </ViewportMenuSurface>
      ) : null}
    </div>
  )
}
