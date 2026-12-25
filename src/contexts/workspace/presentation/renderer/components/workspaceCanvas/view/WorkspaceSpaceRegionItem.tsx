import React from 'react'
import type { WorkspaceSpaceRect } from '../../../types'
import type { SpaceVisual } from '../types'
import type { SpaceFrameHandleMode } from '../../../utils/spaceLayout'
import { WorkspaceSpaceOperationOverlay } from './WorkspaceSpaceOperationOverlay'

/** A Space's plane under its windows, with the bands around its edge that move and resize it. */
export function WorkspaceSpaceRegionItem({
  space,
  resolvedRect,
  isSelected,
  isDragSurfaceSelectionMode,
  busyOperationLabel,
  handleSpaceDragHandlePointerDown,
  updateHandleCursor,
}: {
  space: SpaceVisual
  resolvedRect: WorkspaceSpaceRect
  isSelected: boolean
  isDragSurfaceSelectionMode: boolean
  busyOperationLabel: string | null
  handleSpaceDragHandlePointerDown: (
    event: React.PointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>,
    spaceId: string,
    options?: { mode?: SpaceFrameHandleMode },
  ) => void
  updateHandleCursor: (
    event: React.PointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>,
    rect: WorkspaceSpaceRect,
    mode: SpaceFrameHandleMode,
  ) => void
}): React.JSX.Element {
  const className = [
    'workspace-space-region',
    space.parentSpaceId ? 'workspace-space-region--child' : null,
    isSelected ? 'workspace-space-region--selected' : null,
    busyOperationLabel ? 'workspace-space-region--busy' : null,
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <>
      <div
        data-cove-part="space"
        className={className}
        data-testid={`workspace-space-region-${space.id}`}
        data-parent-space-id={space.parentSpaceId ?? undefined}
        data-cove-label-color={space.labelColor ?? undefined}
        style={{
          transform: `translate(${resolvedRect.x}px, ${resolvedRect.y}px)`,
          width: resolvedRect.width,
          height: resolvedRect.height,
        }}
      >
        {isSelected && isDragSurfaceSelectionMode ? (
          <div
            className="workspace-space-region__drag-surface"
            data-testid={`workspace-space-drag-surface-${space.id}`}
            onPointerDown={event => {
              handleSpaceDragHandlePointerDown(event, space.id, { mode: 'region' })
            }}
            onPointerMove={event => {
              updateHandleCursor(event, resolvedRect, 'region')
            }}
            onMouseDown={event => {
              handleSpaceDragHandlePointerDown(event, space.id, { mode: 'region' })
            }}
            onMouseMove={event => {
              updateHandleCursor(event, resolvedRect, 'region')
            }}
          />
        ) : null}
        {(['top', 'right', 'bottom', 'left'] as const).map(side => (
          <div
            key={side}
            className={`workspace-space-region__drag-handle workspace-space-region__drag-handle--${side}`}
            data-testid={`workspace-space-drag-${space.id}-${side}`}
            onPointerDown={event => {
              handleSpaceDragHandlePointerDown(event, space.id, {
                mode: 'auto',
              })
            }}
            onPointerMove={event => {
              updateHandleCursor(event, resolvedRect, 'auto')
            }}
            onMouseDown={event => {
              handleSpaceDragHandlePointerDown(event, space.id, {
                mode: 'auto',
              })
            }}
            onMouseMove={event => {
              updateHandleCursor(event, resolvedRect, 'auto')
            }}
          />
        ))}
      </div>
      {busyOperationLabel ? (
        <WorkspaceSpaceOperationOverlay
          spaceId={space.id}
          rect={resolvedRect}
          label={busyOperationLabel}
        />
      ) : null}
    </>
  )
}
