import React from 'react'
import type { Node } from '@xyflow/react'
import type { LabelColor } from '@shared/types/labelColor'
import type { AgentNodeData, TerminalNodeData, WorkspaceSpaceState } from '../../../types'
import { WorkspaceCanvasActionBar } from './WorkspaceCanvasActionBar'
import { WorkspaceCanvasNavigator } from './WorkspaceCanvasNavigator'
import { WorkspaceCanvasTopOverlays } from './WorkspaceCanvasTopOverlays'
import { WorkspaceLabelColorFilter } from './WorkspaceLabelColorFilter'
import { WorkspaceSelectionBar } from './WorkspaceSelectionBar'

/**
 * The canvas's own controls. They live beside the canvas element, not inside it, so a press, a
 * scroll or a key on them never reaches the canvas's gestures, wherever the shell shows them.
 * What the shell has no place for floats in this layer, laid out so that nothing overlaps.
 */
export function WorkspaceCanvasChrome({
  canvasRef,
  nodes,
  spaces,
  defaultAgentProvider,
  usedLabelColors,
  activeLabelColorFilter,
  onToggleLabelColorFilter,
}: {
  canvasRef: React.RefObject<HTMLDivElement | null>
  nodes: readonly Node<TerminalNodeData>[]
  spaces: WorkspaceSpaceState[]
  defaultAgentProvider: AgentNodeData['provider']
  usedLabelColors: LabelColor[]
  activeLabelColorFilter: LabelColor | null
  onToggleLabelColorFilter: (color: LabelColor) => void
}): React.JSX.Element {
  return (
    <div className="workspace-canvas-chrome" data-testid="workspace-canvas-chrome">
      <WorkspaceCanvasTopOverlays spaces={spaces} />
      <div className="workspace-canvas-chrome__center">
        <WorkspaceSelectionBar nodes={nodes} spaces={spaces} />
        <WorkspaceCanvasActionBar
          canvasRef={canvasRef}
          defaultAgentProvider={defaultAgentProvider}
        />
      </div>
      <div className="workspace-canvas-chrome__corner">
        <WorkspaceCanvasNavigator
          hasWindows={nodes.length > 0}
          filter={
            <WorkspaceLabelColorFilter
              usedColors={usedLabelColors}
              activeColor={activeLabelColorFilter}
              onToggle={onToggleLabelColorFilter}
            />
          }
        />
      </div>
    </div>
  )
}
