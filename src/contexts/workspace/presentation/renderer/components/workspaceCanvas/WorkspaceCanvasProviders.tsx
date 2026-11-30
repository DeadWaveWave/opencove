import {
  WorkspaceCanvasNodeTypesProvider,
  type WorkspaceCanvasNodeTypesParams,
} from './nodeTypes.context'
import type { ReactNode } from 'react'
import { useReactFlow, type Node } from '@xyflow/react'
import type { TerminalNodeData } from '../../types'
import type { CanvasCommands } from './canvasCommands'
import { CanvasCommandsContext } from './canvasCommands.context'
import { WorkspaceCollapseProvider } from './collapse/WorkspaceCollapseProvider'
import type { CanvasCollapseCommands } from './collapse/useCanvasCollapse'
import { WindowNodeContextMenuProvider } from './view/WindowNodeContextMenuContext'
import { FilesystemNodesContext } from './FilesystemNodesContext'
import { useFilesystemNodes, type FilesystemNodesParams } from './hooks/useFilesystemNodes'
import { WorkspaceDocumentNavigationContext } from './WorkspaceDocumentNavigationContext'
import { useWorkspaceDocumentNavigation } from './hooks/useWorkspaceDocumentNavigation'

export function WorkspaceCanvasProviders({
  collapse,
  commands,
  nodeTypesParameters,
  children,
  openSpaceExplorer,
  openExplorerSpaceId,
  ...filesystemParams
}: FilesystemNodesParams & {
  nodeTypesParameters: WorkspaceCanvasNodeTypesParams
  collapse: CanvasCollapseCommands
  commands: CanvasCommands
  children: ReactNode
  openSpaceExplorer: (spaceId: string) => void
  openExplorerSpaceId: string | null
}) {
  const filesystem = useFilesystemNodes(filesystemParams)
  const reactFlow = useReactFlow<Node<TerminalNodeData>>()
  const documentNavigation = useWorkspaceDocumentNavigation({
    ...filesystemParams,
    reactFlow,
    expandNode: collapse.expandNode,
    openSpaceExplorer,
    openExplorerSpaceId,
  })
  return (
    <WorkspaceCanvasNodeTypesProvider value={nodeTypesParameters}>
      <CanvasCommandsContext value={commands}>
        <WindowNodeContextMenuProvider>
          <WorkspaceCollapseProvider workspaceId={filesystemParams.workspaceId} commands={collapse}>
            <FilesystemNodesContext value={filesystem.actions}>
              <div
                style={{ display: 'contents' }}
                onDragOver={filesystem.handleDragOver}
                onDrop={filesystem.handleDrop}
                onDragOverCapture={filesystem.handleNativeDragOver}
                onDropCapture={filesystem.handleNativeDrop}
              >
                <WorkspaceDocumentNavigationContext value={documentNavigation}>
                  {children}
                </WorkspaceDocumentNavigationContext>
              </div>
            </FilesystemNodesContext>
          </WorkspaceCollapseProvider>
        </WindowNodeContextMenuProvider>
      </CanvasCommandsContext>
    </WorkspaceCanvasNodeTypesProvider>
  )
}
