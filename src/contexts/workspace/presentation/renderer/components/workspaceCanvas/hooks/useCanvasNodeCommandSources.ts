import type { Edge, Node, ReactFlowInstance } from '@xyflow/react'
import type { TerminalNodeData } from '../../../types'
import type { CanvasNodeCommands } from '../nodeCommands'
import type { WorkspaceCanvasProps } from '../types'
import { useComposedCanvasNodeCommands } from './useCanvasNodeCommands'
import type { useWorkspaceCanvasAgentSupport } from './useCanvasAgentSupport'
import type { useWorkspaceCanvasInteractions } from './useInteractions'
import type { useWorkspaceCanvasNoteToTaskConversion } from './useNoteToTaskConversion'
import type { useWorkspaceCanvasRoleActions } from './useRoleActions'
import type { useWorkspaceCanvasTaskUi } from './useCanvasTaskUi'
import type { UseWorkspaceCanvasNodesStoreResult } from './useNodesStore.types'
import { useWorkspaceCanvasSelectNode } from './useSelectNode'
import { useWorkspaceCanvasAgentLastMessageCopy } from './useAgentLastMessageToNote'

type Result<Hook extends (...args: never[]) => unknown> = ReturnType<Hook>

/**
 * Composes the windows' commands (S7 of #647) from the feature hooks' functions. Each source names
 * what it supplies (`Pick`), as the canvas commands' sources do; the mapping to the commands is
 * the one `useComposedCanvasNodeCommands` documents.
 */
export function useCanvasNodeCommandsFromSources({
  reactFlow,
  readAgentSettings,
  onShowMessage,
  interactions,
  nodeStore,
  agentSupport,
  taskUi,
  roleActions,
  noteToTask,
}: {
  reactFlow: ReactFlowInstance<Node<TerminalNodeData>, Edge>
  readAgentSettings: WorkspaceCanvasProps['readAgentSettings']
  onShowMessage: WorkspaceCanvasProps['onShowMessage']
  interactions: Pick<Result<typeof useWorkspaceCanvasInteractions>, 'clearNodeSelection'>
  nodeStore: Pick<
    UseWorkspaceCanvasNodesStoreResult,
    | 'resizeNode'
    | 'setNodeLabelColorOverride'
    | 'updateNodeScrollback'
    | 'updateTerminalTitle'
    | 'clearTerminalAgentOverlay'
    | 'renameTerminalTitle'
    | 'updateNoteText'
    | 'renameNoteTitle'
    | 'updateWebsiteUrl'
    | 'setWebsitePinned'
    | 'setWebsiteSession'
    | 'setWebsiteMode'
    | 'setWebsiteFullscreen'
    | 'updateRoleInput'
    | 'updateRoleProvider'
  >
  agentSupport: Pick<
    Result<typeof useWorkspaceCanvasAgentSupport>,
    'reloadAgentNode' | 'listAgentSessionsForNode' | 'switchAgentNodeSession'
  >
  taskUi: Pick<
    Result<typeof useWorkspaceCanvasTaskUi>,
    | 'requestNodeClose'
    | 'requestNodeDelete'
    | 'runTaskAgent'
    | 'resumeTaskAgentSession'
    | 'removeTaskAgentSessionRecord'
    | 'openTaskEditor'
    | 'quickUpdateTaskTitle'
    | 'quickUpdateTaskRequirement'
    | 'updateTaskStatus'
  >
  roleActions: Pick<Result<typeof useWorkspaceCanvasRoleActions>, 'runRole'>
  noteToTask: Pick<Result<typeof useWorkspaceCanvasNoteToTaskConversion>, 'convertNoteToTask'>
}): CanvasNodeCommands {
  const selectNode = useWorkspaceCanvasSelectNode()
  const copyLastAgentMessage = useWorkspaceCanvasAgentLastMessageCopy({ onShowMessage })
  return useComposedCanvasNodeCommands({
    reactFlow,
    readAgentSettings,
    selectNode,
    copyLastAgentMessage,
    clearNodeSelection: interactions.clearNodeSelection,
    requestNodeClose: taskUi.requestNodeClose,
    requestNodeDelete: taskUi.requestNodeDelete,
    resizeNode: nodeStore.resizeNode,
    setNodeLabelColorOverride: nodeStore.setNodeLabelColorOverride,
    updateScrollback: nodeStore.updateNodeScrollback,
    recordCommandRun: nodeStore.updateTerminalTitle,
    clearAgentOverlay: nodeStore.clearTerminalAgentOverlay,
    renameTerminalTitle: nodeStore.renameTerminalTitle,
    reloadAgentSession: agentSupport.reloadAgentNode,
    listAgentSessions: agentSupport.listAgentSessionsForNode,
    switchAgentSession: agentSupport.switchAgentNodeSession,
    updateNoteText: nodeStore.updateNoteText,
    renameNoteTitle: nodeStore.renameNoteTitle,
    convertNoteToTask: noteToTask.convertNoteToTask,
    updateWebsiteUrl: nodeStore.updateWebsiteUrl,
    setWebsitePinned: nodeStore.setWebsitePinned,
    setWebsiteSession: nodeStore.setWebsiteSession,
    setWebsiteMode: nodeStore.setWebsiteMode,
    setWebsiteFullscreen: nodeStore.setWebsiteFullscreen,
    updateRoleInput: nodeStore.updateRoleInput,
    updateRoleProvider: nodeStore.updateRoleProvider,
    runRole: roleActions.runRole,
    runTaskAgent: taskUi.runTaskAgent,
    resumeTaskAgentSession: taskUi.resumeTaskAgentSession,
    removeTaskAgentSessionRecord: taskUi.removeTaskAgentSessionRecord,
    openTaskEditor: taskUi.openTaskEditor,
    updateTaskTitle: taskUi.quickUpdateTaskTitle,
    updateTaskRequirement: taskUi.quickUpdateTaskRequirement,
    updateTaskStatus: taskUi.updateTaskStatus,
  })
}
