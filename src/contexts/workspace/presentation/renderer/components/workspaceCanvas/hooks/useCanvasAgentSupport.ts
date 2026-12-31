import { useCallback } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { useReadCanvasDocument } from '../../../store/canvasStoreContext'
import { useWorkspaceCanvasAgentLauncher } from './useAgentLauncher'
import { useWorkspaceCanvasAgentNodeLifecycle } from './useAgentNodeLifecycle'
import { useTerminalAgentSessionActions } from './useTerminalAgentSessionActions'

export function useWorkspaceCanvasAgentSupport({
  bumpAgentLaunchToken,
  isAgentLaunchTokenCurrent,
  readAgentSettings,
  readTerminalDisplayCalibration,
  workspaceId,
  workspacePath,
  environmentVariables,
  onShowMessage,
  createNodeForSession,
}: {
  bumpAgentLaunchToken: Parameters<
    typeof useWorkspaceCanvasAgentNodeLifecycle
  >[0]['bumpAgentLaunchToken']
  isAgentLaunchTokenCurrent: Parameters<
    typeof useWorkspaceCanvasAgentNodeLifecycle
  >[0]['isAgentLaunchTokenCurrent']
  readAgentSettings: Parameters<typeof useWorkspaceCanvasAgentLauncher>[0]['readAgentSettings']
  readTerminalDisplayCalibration: Parameters<
    typeof useWorkspaceCanvasAgentNodeLifecycle
  >[0]['readTerminalDisplayCalibration']
  workspaceId: Parameters<typeof useWorkspaceCanvasAgentLauncher>[0]['workspaceId']
  workspacePath: Parameters<typeof useWorkspaceCanvasAgentLauncher>[0]['workspacePath']
  environmentVariables?: Record<string, string>
  onShowMessage?: Parameters<typeof useWorkspaceCanvasAgentLauncher>[0]['onShowMessage']
  createNodeForSession: Parameters<
    typeof useWorkspaceCanvasAgentLauncher
  >[0]['createNodeForSession']
}): Omit<ReturnType<typeof useWorkspaceCanvasAgentNodeLifecycle>, 'switchAgentNodeSession'> & {
  /** Rejects when the window did not end up on the session, or it is not known whether it did. */
  switchAgentNodeSession: (
    nodeId: string,
    summary: Parameters<
      ReturnType<typeof useWorkspaceCanvasAgentNodeLifecycle>['switchAgentNodeSession']
    >[1],
  ) => Promise<void>
  /** Opens a new session of the window's agent in a window beside it; the ended one stays readable. */
  startNewAgentSession: (nodeId: string) => Promise<void>
} & Pick<
    ReturnType<typeof useWorkspaceCanvasAgentLauncher>,
    'openAgentLauncher' | 'openAgentLauncherForProvider' | 'launchAgentAtFlowPosition'
  > {
  const { t } = useTranslation()
  const readDocument = useReadCanvasDocument()
  const lifecycle = useWorkspaceCanvasAgentNodeLifecycle({
    workspaceId,
    workspacePath,
    bumpAgentLaunchToken,
    isAgentLaunchTokenCurrent,
    readAgentSettings,
    readTerminalDisplayCalibration,
    environmentVariables,
  })
  const overlayActions = useTerminalAgentSessionActions({ onShowMessage })
  const {
    buildAgentNodeTitle,
    launchAgentInNode,
    reloadAgentNode: reloadLifecycleAgent,
    listAgentSessionsForNode: listLifecycleAgentSessions,
    switchAgentNodeSession: switchLifecycleAgentSession,
  } = lifecycle
  const { reloadOverlayAgent, listOverlayAgentSessions, switchOverlayAgentSession } = overlayActions

  const { openAgentLauncher, openAgentLauncherForProvider, launchAgentAtFlowPosition } =
    useWorkspaceCanvasAgentLauncher({
      readAgentSettings,
      workspaceId,
      workspacePath,
      environmentVariables,
      onShowMessage,
      createNodeForSession,
      buildAgentNodeTitle,
    })

  // Each is one function for as long as its parts are, so the terminal commands built from them
  // keep their identity across renders.
  const reloadAgentNode = useCallback(
    async (nodeId: string) =>
      (await reloadOverlayAgent(nodeId)) ? undefined : await reloadLifecycleAgent(nodeId),
    [reloadLifecycleAgent, reloadOverlayAgent],
  )
  const listAgentSessionsForNode = useCallback(
    async (nodeId: string, limit?: number) => {
      const sessions = await listOverlayAgentSessions(nodeId, limit)
      return sessions ?? (await listLifecycleAgentSessions(nodeId, limit))
    },
    [listLifecycleAgentSessions, listOverlayAgentSessions],
  )
  const switchAgentNodeSession = useCallback(
    async (nodeId: string, summary: Parameters<typeof switchLifecycleAgentSession>[1]) => {
      if (await switchOverlayAgentSession(nodeId, summary)) {
        return
      }
      // A switch that did not happen rejects, so the window does not announce it (or offer to
      // undo it); the relaunch has already reported why on the window.
      if (!(await switchLifecycleAgentSession(nodeId, summary))) {
        throw new Error(t('messages.agentSessionSwitchIncomplete'))
      }
    },
    [switchLifecycleAgentSession, switchOverlayAgentSession, t],
  )

  const startNewAgentSession = useCallback(
    async (nodeId: string) => {
      const canvasDocument = readDocument()
      const node = canvasDocument.nodes.find(candidate => candidate.id === nodeId)
      const agent = node?.data.agent
      if (!node || !agent) {
        return
      }
      const provider = agent.provider
      // The launch centers its window on the anchor: one window width to the right, past a gap.
      const gap = 32
      await launchAgentAtFlowPosition(
        {
          x: node.position.x + node.data.width * 1.5 + gap,
          y: node.position.y + node.data.height / 2,
        },
        provider,
        {
          spaceId: canvasDocument.spaces.find(space => space.nodeIds.includes(nodeId))?.id ?? null,
          executionDirectory: agent.executionDirectory,
          workerBinding: node.data.workerBinding ?? null,
          model: agent.model,
        },
      )
    },
    [launchAgentAtFlowPosition, readDocument],
  )

  return {
    startNewAgentSession,
    buildAgentNodeTitle,
    launchAgentInNode,
    reloadAgentNode,
    listAgentSessionsForNode,
    switchAgentNodeSession,
    openAgentLauncher,
    openAgentLauncherForProvider,
    launchAgentAtFlowPosition,
  }
}
