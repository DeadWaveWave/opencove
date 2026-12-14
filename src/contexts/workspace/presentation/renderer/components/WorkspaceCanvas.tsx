import React from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import { WorkspaceCanvasInner } from './WorkspaceCanvasInner'
import type { WorkspaceCanvasProps } from './workspaceCanvas/types'
import { CanvasStoreProvider } from '../store/canvasStoreContext'
import { DocumentMarkdownRendererContext } from './DocumentNode.markdownRenderer'
import { useTerminalMetrics } from './workspaceCanvas/hooks/useTerminalDisplayMetrics'

function WorkspaceCanvasComponent(props: WorkspaceCanvasProps): React.JSX.Element {
  const terminalDisplayMetrics = useTerminalMetrics(
    props.agentSettings.terminalFontSize,
    props.terminalDisplayCalibration ?? null,
  )
  return (
    <DocumentMarkdownRendererContext.Provider value={props.documentMarkdownRenderer ?? null}>
      <CanvasStoreProvider workspaceId={props.workspaceId}>
        <ReactFlowProvider>
          <WorkspaceCanvasInner {...props} terminalDisplayMetrics={terminalDisplayMetrics} />
        </ReactFlowProvider>
      </CanvasStoreProvider>
    </DocumentMarkdownRendererContext.Provider>
  )
}

export const WorkspaceCanvas = React.memo(WorkspaceCanvasComponent)
