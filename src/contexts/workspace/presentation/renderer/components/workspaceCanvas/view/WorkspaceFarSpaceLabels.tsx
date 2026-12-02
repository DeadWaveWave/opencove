import React, { useMemo } from 'react'
import { ViewportPortal } from '@xyflow/react'
import { Button } from '@app/renderer/components/ui/Button'
import type { WorkspaceSpaceRect } from '../../../types'
import type { SpaceVisual } from '../types'
import { useCanvasCommands } from '../canvasCommands.context'
import { buildFarSpaceLabels, type FarSpaceLabel } from './farSpaceLabels'
import { useCanvasLod } from './useCanvasLod'

/** A press on a name is the name's: it must not start a pan, a selection or a node drag. */
function keepPointerOnLabel(event: React.SyntheticEvent): void {
  event.stopPropagation()
}

const FarSpaceLabelView = React.memo(function FarSpaceLabelView({
  label,
  onActivate,
}: {
  label: FarSpaceLabel
  onActivate: (spaceId: string) => void
}): React.JSX.Element {
  // The name is the accessible name too: the whole of it, even when the label shows it cut.
  return (
    <Button
      variant="ghost"
      size="sm"
      className="workspace-far-space-label nodrag nopan"
      data-testid={`workspace-far-space-label-${label.id}`}
      data-cove-label-color={label.labelColor ?? undefined}
      style={
        {
          '--workspace-far-space-label-x': `${label.x}px`,
          '--workspace-far-space-label-y': `${label.y}px`,
          '--workspace-far-space-label-width': `${label.width}px`,
          ...(label.headroom === null
            ? {}
            : { '--workspace-far-space-label-headroom': `${label.headroom}px` }),
        } as React.CSSProperties
      }
      onPointerDown={keepPointerOnLabel}
      onMouseDown={keepPointerOnLabel}
      onClick={event => {
        event.stopPropagation()
        onActivate(label.id)
      }}
    >
      {label.labelColor ? (
        <span
          className="cove-label-dot cove-label-dot--solid"
          data-cove-label-color={label.labelColor}
          aria-hidden="true"
        />
      ) : null}
      <span className="workspace-far-space-label__name">{label.name}</span>
    </Button>
  )
})

/**
 * Far view's Space names, the map's labels. From far away a Space is found and entered, not edited:
 * each name is one control that flies to its Space, with no rename and no Space actions (the
 * Space's own caption, which has them, is not drawn in far view). Names sit in their own layer above
 * the far tiles, never wider than their Space, and never rise into another Space: with too little
 * room above, a name sinks onto and then into its own frame.
 */
export const WorkspaceFarSpaceLabels = React.memo(function WorkspaceFarSpaceLabels({
  canvasRef,
  spaceVisuals,
  spaceFramePreview,
}: {
  canvasRef: React.RefObject<HTMLDivElement | null>
  spaceVisuals: SpaceVisual[]
  spaceFramePreview: ReadonlyMap<string, WorkspaceSpaceRect> | null
}): React.JSX.Element | null {
  const lod = useCanvasLod(canvasRef)
  const focusSpace = useCanvasCommands().spaces.focusInViewport
  const labels = useMemo(
    () => (lod === 'far' ? buildFarSpaceLabels(spaceVisuals, spaceFramePreview) : []),
    [lod, spaceVisuals, spaceFramePreview],
  )
  const activate = React.useCallback(
    (spaceId: string) => {
      focusSpace(spaceId)
    },
    [focusSpace],
  )
  if (lod !== 'far') {
    return null
  }
  return (
    <ViewportPortal>
      <div className="workspace-far-space-labels" data-testid="workspace-far-space-labels">
        {labels.map(label => (
          <FarSpaceLabelView key={label.id} label={label} onActivate={activate} />
        ))}
      </div>
    </ViewportPortal>
  )
})
