import { useEffect } from 'react'
import type { WorkspaceCanvasInnerProps } from '../types'
import {
  readAgentReloadOutcome,
  registerAgentReloadExecutor,
} from '../../../utils/agentReloadRequests'
import { findAgentNode } from './useAgentNodeLifecycle.support'
import { useReadCanvasDocument } from '../../../store/canvasStoreContext'
import { useWorkspaceCanvasAgentSupport } from './useCanvasAgentSupport'
import { useWorkspaceCanvasTaskUi } from './useCanvasTaskUi'
import type { UseWorkspaceCanvasNodesStoreResult } from './useNodesStore.types'
import { useWorkspaceCanvasRoleActions } from './useRoleActions'

function readNoCalibration(): null {
  return null
}

/**
 * The three features of the canvas that start agents and agent-backed windows: the agent launcher,
 * the tasks and the roles (S9 of #647). They share the launch configuration (workspace, path,
 * environment, settings and calibration readers) and the node store's creators, and the tasks and
 * roles use the agent support's title and launch functions. The commands read their owners when
 * they run; this hook only wires the features to each other and to the canvas's configuration.
 */
export function useWorkspaceCanvasLaunchFeatures({
  config,
  nodeStore,
}: {
  config: Pick<
    WorkspaceCanvasInnerProps,
    | 'workspaceId'
    | 'workspacePath'
    | 'environmentVariables'
    | 'agentSettings'
    | 'readAgentSettings'
    | 'readTerminalDisplayCalibration'
    | 'onShowMessage'
  >
  nodeStore: Pick<
    UseWorkspaceCanvasNodesStoreResult,
    | 'bumpAgentLaunchToken'
    | 'isAgentLaunchTokenCurrent'
    | 'createNodeForSession'
    | 'createTaskNode'
    | 'closeNode'
    | 'createRoleNode'
    | 'updateRoleInput'
    | 'appendRoleRunRecord'
  >
}) {
  const { workspaceId, workspacePath, environmentVariables, agentSettings, readAgentSettings } =
    config
  const { onShowMessage, readTerminalDisplayCalibration = readNoCalibration } = config
  const { standardWindowSizeBucket } = agentSettings
  const readDocument = useReadCanvasDocument()
  const agentSupport = useWorkspaceCanvasAgentSupport({
    bumpAgentLaunchToken: nodeStore.bumpAgentLaunchToken,
    isAgentLaunchTokenCurrent: nodeStore.isAgentLaunchTokenCurrent,
    createNodeForSession: nodeStore.createNodeForSession,
    readAgentSettings,
    readTerminalDisplayCalibration,
    workspaceId,
    workspacePath,
    environmentVariables,
    onShowMessage,
  })
  // `opencove agent restart` reaches this canvas's Reload session through the Worker's claim.
  const { reloadAgentNode } = agentSupport
  useEffect(
    () =>
      registerAgentReloadExecutor(workspaceId, {
        hasAgentNode: nodeId => findAgentNode(nodeId, readDocument().nodes) !== null,
        reload: async nodeId => {
          const unanswered = await reloadAgentNode(nodeId)
          return unanswered
            ? null
            : readAgentReloadOutcome(findAgentNode(nodeId, readDocument().nodes))
        },
      }),
    [workspaceId, readDocument, reloadAgentNode],
  )
  const taskUi = useWorkspaceCanvasTaskUi({
    agentTaskTagOptions: agentSettings.taskTagOptions,
    readAgentSettings,
    readTerminalDisplayCalibration,
    createNodeForSession: nodeStore.createNodeForSession,
    buildAgentNodeTitle: agentSupport.buildAgentNodeTitle,
    launchAgentInNode: agentSupport.launchAgentInNode,
    workspaceId,
    workspacePath,
    environmentVariables,
    standardWindowSizeBucket,
    createTaskNode: nodeStore.createTaskNode,
    closeNode: nodeStore.closeNode,
  })
  const roleActions = useWorkspaceCanvasRoleActions({
    workspaceId,
    workspacePath,
    environmentVariables,
    agentSettings,
    readAgentSettings,
    readDocument,
    onShowMessage,
    standardWindowSizeBucket,
    createRoleNode: nodeStore.createRoleNode,
    createNodeForSession: nodeStore.createNodeForSession,
    updateRoleInput: nodeStore.updateRoleInput,
    appendRoleRunRecord: nodeStore.appendRoleRunRecord,
    buildAgentNodeTitle: agentSupport.buildAgentNodeTitle,
  })
  return { agentSupport, taskUi, roleActions }
}
