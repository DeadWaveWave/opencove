import {
  WorkspaceCanvasNodeTypesProvider,
  type WorkspaceCanvasNodeTypesParams,
} from './nodeTypes.context'
import type { ReactNode } from 'react'
import { useReactFlow, type Node } from '@xyflow/react'
import type { TerminalNodeData } from '../../types'
import { WorkspaceCollapseProvider } from './collapse/WorkspaceCollapseProvider'
import type { CanvasCollapseCommands } from './collapse/useCanvasCollapse'
import { WindowNodeContextMenuProvider } from './view/WindowNodeContextMenuContext'
import { FilesystemNodesContext } from './FilesystemNodesContext'
import { useFilesystemNodes, type FilesystemNodesParams } from './hooks/useFilesystemNodes'
import { WorkspaceDocumentNavigationContext } from './WorkspaceDocumentNavigationContext'
import { useWorkspaceDocumentNavigation } from './hooks/useWorkspaceDocumentNavigation'

export function WorkspaceCanvasProviders({
  collapse,
  nodeTypesParameters,
  children,
  openSpaceExplorer,
  openExplorerSpaceId,
  ...filesystemParams
}: FilesystemNodesParams & {
  nodeTypesParameters: WorkspaceCanvasNodeTypesParams
  collapse: CanvasCollapseCommands
  children: ReactNode
  openSpaceExplorer: (spaceId: string) => void
  openExplorerSpaceId: string | null
}) {
  const filesystem = useFilesystemNodes(filesystemParams)
  const reactFlow = useReactFlow<Node<TerminalNodeData>>()
  const documentNavigation = useWorkspaceDocumentNavigation({
    ...filesystemParams,
    createDocumentNode: filesystemParams.nodeStore.createDocumentNode,
    reactFlow,
    expandNode: collapse.expandNode,
    openSpaceExplorer,
    openExplorerSpaceId,
  })
  return (
    <WorkspaceCanvasNodeTypesProvider value={nodeTypesParameters}>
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
    </WorkspaceCanvasNodeTypesProvider>
  )
}
