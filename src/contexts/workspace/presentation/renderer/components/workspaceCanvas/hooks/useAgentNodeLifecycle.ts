import { requestCanonicalRefresh } from '../../../utils/persistence/canonicalRefresh'
import {
  confirmManagedClaudeRuntime,
  projectManagedClaudeRuntimeData,
} from '../../../utils/managedClaudeProjection'
import { useAgentNodeSessionControls } from './useAgentNodeSessionControls'
import { planManagedClaudeRelaunch } from '@contexts/workspace/application/agentLifecycle/managedClaudeRelaunch'
import {
  isManagedClaudeRuntimeKept,
  readManagedClaudeBinding,
} from '../../../utils/managedClaudeLifecycle'
import type {
  ManagedClaudeLaunchIntent,
  ManagedClaudeLifecycleReceipt,
} from '@shared/contracts/managedClaudeLaunch'
import { useCallback } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { resolveEnabledEnvForAgent } from '@contexts/settings/domain/agentEnv'
import type { AgentNodeData } from '../../../types'
import { resolveInitialAgentRuntimeStatus } from '../../../utils/agentRuntimeStatus'
import {
  clearResumeSessionBinding,
  isResumeSessionBindingVerified,
  resolveLaunchedAgentResumeBinding,
} from '../../../utils/agentResumeBinding'
import { invalidateCachedTerminalScreenState } from '../../terminalNode/screenStateCache'
import { killPreparedSession } from '../../../utils/terminalPreparationApi'
import { toErrorMessage, toFailureMessage } from '@app/renderer/shell/utils/format'
import { isOutcomeUnknown } from '@shared/errors/unansweredRequestMessage'
import { toMountBindingFailureMessage } from '../helpers'
import {
  resolveWorkspaceAgentLaunchBinding,
  type WorkspaceAgentLaunchBinding,
} from './useWorkspaceAgentLaunch.shared'
import {
  buildAgentNodeTitle as formatAgentNodeTitle,
  findLinkedTaskTitleForAgent,
} from '../../../utils/agentTitle'
import { useAgentNodeSessionSwitch } from './useAgentNodeSessionSwitch'
import type { WorkspaceCanvasProps } from '../types'
import { expectedDirectoryAfterRelaunch } from '../windowDirectory'
import { useCanvasDocumentCommands, useReadCanvasDocument } from '../../../store/canvasStoreContext'
import { useCanvasNodeWriter } from './useCanvasNodeWriter'
import { resolveTerminalDisplayMetrics } from './useTerminalDisplayMetrics'
import {
  preflightAgentRelaunch,
  setAgentRelaunchRefusal,
  setAgentSessionUnconfirmed,
  findAgentNode,
  launchAgentRuntime,
  normalizeOptionalString,
  resolveAgentRuntimeLaunchFrameSize,
  type AgentNodeLaunchOverrides,
  type AgentRuntimeNode,
  type RelaunchAgentNodeOptions,
  type UnansweredRelaunch,
} from './useAgentNodeLifecycle.support'

interface UseAgentNodeLifecycleParams {
  workspaceId: string
  workspacePath: string
  bumpAgentLaunchToken: (nodeId: string) => number
  isAgentLaunchTokenCurrent: (nodeId: string, token: number) => boolean
  /**
   * The launch fields (`agentFullAccess`, `codexReuseRunningAppServer`, `defaultTerminalProfileId`,
   * `terminalFontSize`, `agentEnvByProvider`, `agentExecutablePathOverrideByProvider`) are read
   * from the app's settings when a launch starts, not when this hook renders.
   */
  readAgentSettings: WorkspaceCanvasProps['readAgentSettings']
  /** What the terminal's measured display adds to the launch geometry, read when a launch starts. */
  readTerminalDisplayCalibration: NonNullable<
    WorkspaceCanvasProps['readTerminalDisplayCalibration']
  >
  environmentVariables?: Record<string, string>
}

export function useWorkspaceCanvasAgentNodeLifecycle({
  workspaceId,
  workspacePath,
  bumpAgentLaunchToken,
  isAgentLaunchTokenCurrent,
  readAgentSettings,
  readTerminalDisplayCalibration,
  environmentVariables,
}: UseAgentNodeLifecycleParams) {
  const { t } = useTranslation()
  const { updateNodes } = useCanvasNodeWriter()
  const documentCommands = useCanvasDocumentCommands()
  const readDocument = useReadCanvasDocument()

  const buildAgentNodeTitle = useCallback(
    (provider: AgentNodeData['provider'], label: string | null): string => {
      return formatAgentNodeTitle(provider, label ?? t('common.defaultModel'))
    },
    [t],
  )

  const setAgentNodeFailure = useCallback(
    (nodeId: string, message: string) => {
      updateNodes(
        prevNodes =>
          prevNodes.map(item => {
            if (item.id !== nodeId) {
              return item
            }

            return {
              ...item,
              data: {
                ...item.data,
                status: 'failed',
                endedAt: new Date().toISOString(),
                lastError: message,
              },
            }
          }),
        { syncLayout: false },
      )
    },
    [updateNodes],
  )

  // The relaunch did not begin, so a session that runs goes on: only the reason is new.
  const refuseRelaunch = useCallback(
    (node: AgentRuntimeNode, message: string) => {
      if (node.data.sessionId.length === 0) {
        setAgentNodeFailure(node.id, message)
        return
      }
      setAgentRelaunchRefusal(node.id, message, updateNodes)
    },
    [setAgentNodeFailure, updateNodes],
  )

  const relaunchAgentNode = useCallback(
    async ({
      nodeId,
      mode,
      executionDirectory,
      expectedDirectory,
      workerBinding,
      prompt,
      resumeSessionId,
      startedAtOverride,
      intent: explicitIntent,
    }: RelaunchAgentNodeOptions): Promise<
      ManagedClaudeLifecycleReceipt | UnansweredRelaunch | undefined
    > => {
      const node = findAgentNode(nodeId, readDocument().nodes)
      if (!node) {
        return undefined
      }
      // The launch is the user's settings as they were when it started, whatever an await lets
      // them become: one read, here, never a copy made when this hook rendered.
      const settings = readAgentSettings()
      const launchData = prompt === undefined ? node.data.agent : { ...node.data.agent, prompt }
      if (!preflightAgentRelaunch(nodeId, mode, launchData, updateNodes)) {
        return undefined
      }
      let binding
      try {
        binding = await readManagedClaudeBinding(nodeId, launchData.provider)
      } catch (error) {
        refuseRelaunch(node, toErrorMessage(error))
        return undefined
      }
      const intent: ManagedClaudeLaunchIntent | undefined =
        explicitIntent ??
        planManagedClaudeRelaunch(binding, mode, resumeSessionId, launchData.provider)
      const linkedTaskTitle = findLinkedTaskTitleForAgent(
        readDocument().nodes,
        nodeId,
        launchData.taskId ?? null,
      )
      const requestedExpectedDirectory =
        expectedDirectory === undefined ? launchData.expectedDirectory : expectedDirectory
      const requestedResumeSessionId =
        mode === 'resume'
          ? normalizeOptionalString(
              resumeSessionId ??
                (isResumeSessionBindingVerified(launchData) ? launchData.resumeSessionId : null),
            )
          : null

      if (mode === 'resume' && !requestedResumeSessionId && !binding) {
        refuseRelaunch(node, t('messages.resumeSessionMissing'))
        return undefined
      }

      if (mode === 'new' && launchData.prompt.trim().length === 0) {
        refuseRelaunch(node, t('messages.agentPromptRequired'))
        return undefined
      }
      const previousRun = {
        directory: executionDirectory ?? launchData.executionDirectory,
        workerBinding: workerBinding === undefined ? node.data.workerBinding : workerBinding,
      }
      let location: WorkspaceAgentLaunchBinding
      try {
        // Decided here, before the running session is ended below.
        location = await resolveWorkspaceAgentLaunchBinding({
          workspaceId,
          workspacePath,
          targetSpace: readDocument().spaces.find(space => space.nodeIds.includes(nodeId)) ?? null,
          previousRun,
          ownedBinding: binding ? node.data.workerBinding : null,
          updateSpaces: documentCommands.updateSpaces,
        })
      } catch (error) {
        refuseRelaunch(node, toMountBindingFailureMessage(error, t))
        return undefined
      }
      const { mountId, executionDirectory: requestedExecutionDirectory } = location
      const env = resolveEnabledEnvForAgent({
        rows: settings.agentEnvByProvider[launchData.provider] ?? [],
      })
      const normalizedExecutablePathOverride =
        settings.agentExecutablePathOverrideByProvider?.[launchData.provider]?.trim() ?? ''
      const executablePathOverride =
        normalizedExecutablePathOverride.length > 0 ? normalizedExecutablePathOverride : null
      const mergedEnv =
        environmentVariables && Object.keys(environmentVariables).length > 0
          ? { ...env, ...environmentVariables }
          : env
      const launchToken = bumpAgentLaunchToken(nodeId)
      // The restore, or another client, can give the window a session while this launch runs. The
      // old one was ended before the launch; nothing else ends or keeps this one.
      const readSessionTakenMeanwhile = (): string | null => {
        const current = findAgentNode(nodeId, readDocument().nodes)?.data.sessionId ?? ''
        return current === node.data.sessionId ? null : normalizeOptionalString(current)
      }
      const launchFrameSize = resolveAgentRuntimeLaunchFrameSize(node)
      try {
        if (!mountId && launchData.shouldCreateDirectory && launchData.directoryMode === 'custom') {
          await window.opencoveApi.workspace.ensureDirectory({ path: requestedExecutionDirectory })

          if (!isAgentLaunchTokenCurrent(nodeId, launchToken)) {
            return undefined
          }
        }

        if (!binding && node.data.sessionId.length > 0) {
          await window.opencoveApi.pty.kill({ sessionId: node.data.sessionId })
          invalidateCachedTerminalScreenState(nodeId, node.data.sessionId)
        }
      } catch (error) {
        if (isOutcomeUnknown(error)) {
          setAgentSessionUnconfirmed(
            nodeId,
            toErrorMessage(error),
            { oldSessionEnded: false },
            updateNodes,
          )
          return { unanswered: error }
        }
        refuseRelaunch(node, toErrorMessage(error))
        return undefined
      }

      if (!isAgentLaunchTokenCurrent(nodeId, launchToken)) {
        return undefined
      }
      updateNodes(
        prevNodes =>
          prevNodes.map(item => {
            if (item.id !== nodeId) {
              return item
            }

            return {
              ...item,
              data: {
                ...item.data,
                width: launchFrameSize.width,
                height: launchFrameSize.height,
                status: 'restoring',
                endedAt: null,
                exitCode: null,
                lastError: null,
                recoveryIssue: null,
                agent:
                  !binding && !intent && mode === 'new' && item.data.agent
                    ? {
                        ...item.data.agent,
                        launchMode: 'new',
                        ...clearResumeSessionBinding(),
                      }
                    : item.data.agent,
              },
            }
          }),
        { syncLayout: false },
      )

      try {
        const launched = await launchAgentRuntime({
          node,
          intent,
          mountId,
          mergedEnv,
          mode,
          executionDirectory: requestedExecutionDirectory,
          prompt: launchData.prompt,
          resumeSessionId: requestedResumeSessionId,
          agentFullAccess: settings.agentFullAccess,
          codexReuseRunningAppServer: settings.codexReuseRunningAppServer,
          defaultTerminalProfileId: settings.defaultTerminalProfileId,
          executablePathOverride,
          terminalFontSize: settings.terminalFontSize,
          terminalDisplayMetrics: resolveTerminalDisplayMetrics({
            terminalFontSize: settings.terminalFontSize,
            terminalDisplayCalibration: readTerminalDisplayCalibration(),
          }),
        })

        if (binding && !launched.managedClaudeLifecycle) {
          requestCanonicalRefresh({ reason: 'uncertain' })
          return undefined
        }
        if (launched.managedClaudeLifecycle) {
          const current = readDocument().nodes.find(item => item.id === nodeId)
          if (!current || !isAgentLaunchTokenCurrent(nodeId, launchToken)) {
            return undefined
          }
          const confirmed = await confirmManagedClaudeRuntime(nodeId, {
            ...current.data,
            sessionId: launched.sessionId,
            managedClaudeBindingObservation: launched.managedClaudeLifecycle.binding,
          })
          if (!confirmed) {
            return undefined
          }
        }
        const ownsNode = binding || launched.managedClaudeLifecycle?.binding.nodeSeen
        if (!isAgentLaunchTokenCurrent(nodeId, launchToken)) {
          if (!launched.managedClaudeLifecycle) {
            void window.opencoveApi.pty
              .kill({ sessionId: launched.sessionId })
              .catch(() => undefined)
          }
          return undefined
        }

        if (!readDocument().nodes.some(item => item.id === nodeId)) {
          if (!launched.managedClaudeLifecycle) {
            void window.opencoveApi.pty
              .kill({ sessionId: launched.sessionId })
              .catch(() => undefined)
          }
          return undefined
        }

        const replacedSessionId = readSessionTakenMeanwhile()
        updateNodes(
          prevNodes =>
            prevNodes.map(item => {
              if (item.id !== nodeId) {
                return item
              }

              const runtimeData = launched.managedClaudeLifecycle
                ? projectManagedClaudeRuntimeData(nodeId, {
                    ...item.data,
                    sessionId: launched.sessionId,
                    managedClaudeBindingObservation: launched.managedClaudeLifecycle.binding,
                  })
                : item.data
              if (!runtimeData) {
                return item
              }
              const nextAgentData: AgentNodeData = {
                ...launchData,
                taskId: item.data.agent?.taskId ?? null,
                launchMode: mode,
                effectiveModel: launched.effectiveModel,
                executionDirectory: launched.executionDirectory,
                expectedDirectory: mountId
                  ? expectedDirectoryAfterRelaunch(requestedExpectedDirectory, {
                      previous: previousRun.directory,
                      launched: launched.executionDirectory,
                    })
                  : requestedExpectedDirectory,
                ...resolveLaunchedAgentResumeBinding(
                  launchData.provider,
                  mode,
                  launched.managedClaudeLifecycle
                    ? launched.managedClaudeLifecycle.binding.tuple.resumeSessionId
                    : mode === 'resume'
                      ? requestedResumeSessionId
                      : launched.resumeSessionId,
                ),
              }

              return {
                ...item,
                data: {
                  ...runtimeData,
                  sessionId: launched.sessionId,
                  runtimeSessionBinding: undefined,
                  agentRuntimeObservation: null,
                  profileId: launched.profileId,
                  runtimeKind: launched.runtimeKind,
                  terminalGeometry: launched.terminalGeometry,
                  workerBinding: ownsNode ? item.data.workerBinding : launched.workerBinding,
                  width: launched.frameSize.width,
                  height: launched.frameSize.height,
                  title:
                    item.data.titlePinnedByUser === true
                      ? item.data.title
                      : buildAgentNodeTitle(
                          launchData.provider,
                          linkedTaskTitle ?? launched.effectiveModel,
                        ),
                  status:
                    mode === 'resume'
                      ? ('standby' as const)
                      : resolveInitialAgentRuntimeStatus(launchData.prompt),
                  startedAt:
                    startedAtOverride ??
                    (mode === 'new'
                      ? launched.startedAt
                      : (item.data.startedAt ?? launched.startedAt)),
                  endedAt: null,
                  exitCode: null,
                  lastError: null,
                  scrollback: mode === 'new' ? null : item.data.scrollback,
                  agent: runtimeData.managedClaudeResumeBindingOwnership
                    ? {
                        ...nextAgentData,
                        resumeSessionId: runtimeData.agent?.resumeSessionId ?? null,
                        resumeSessionIdVerified:
                          runtimeData.agent?.resumeSessionIdVerified === true,
                      }
                    : nextAgentData,
                },
              }
            }),
          { syncLayout: false },
        )
        if (
          replacedSessionId &&
          replacedSessionId !== launched.sessionId &&
          !launched.managedClaudeLifecycle
        ) {
          void killPreparedSession(replacedSessionId).catch(() => undefined)
        }
        return launched.managedClaudeLifecycle
      } catch (error) {
        const isUnknown = isOutcomeUnknown(error)
        const isOldSessionKept =
          !isUnknown &&
          binding !== null &&
          (await isManagedClaudeRuntimeKept(binding, launchData.provider))
        if (!isAgentLaunchTokenCurrent(nodeId, launchToken)) {
          return undefined
        }

        if (isUnknown) {
          setAgentSessionUnconfirmed(
            nodeId,
            toErrorMessage(error),
            { oldSessionEnded: !binding && !readSessionTakenMeanwhile() },
            updateNodes,
          )
          return { unanswered: error }
        }
        if (isOldSessionKept || readSessionTakenMeanwhile()) {
          setAgentRelaunchRefusal(nodeId, toErrorMessage(error), updateNodes, node.data)
        } else {
          setAgentNodeFailure(
            nodeId,
            toFailureMessage(error, message => t('messages.agentLaunchFailed', { message })),
          )
        }
        return undefined
      }
    },
    [
      buildAgentNodeTitle,
      bumpAgentLaunchToken,
      documentCommands,
      environmentVariables,
      isAgentLaunchTokenCurrent,
      readAgentSettings,
      readDocument,
      refuseRelaunch,
      setAgentNodeFailure,
      t,
      readTerminalDisplayCalibration,
      updateNodes,
      workspaceId,
      workspacePath,
    ],
  )

  const launchAgentInNode = useCallback(
    async (nodeId: string, mode: 'new' | 'resume', overrides?: AgentNodeLaunchOverrides) => {
      await relaunchAgentNode({ ...overrides, nodeId, mode })
    },
    [relaunchAgentNode],
  )

  const reloadAgentNode = useCallback(
    async (nodeId: string): Promise<UnansweredRelaunch | undefined> => {
      const node = findAgentNode(nodeId, readDocument().nodes)
      if (!node) {
        return undefined
      }

      try {
        const binding = await readManagedClaudeBinding(nodeId, node.data.agent.provider)
        const result = await relaunchAgentNode({
          nodeId,
          mode: binding || isResumeSessionBindingVerified(node.data.agent) ? 'resume' : 'new',
          ...(binding ? { intent: { kind: 'resumeCurrent' } } : {}),
        })
        return result && 'unanswered' in result ? result : undefined
      } catch (error) {
        refuseRelaunch(node, toErrorMessage(error))
        return undefined
      }
    },
    [readDocument, relaunchAgentNode, refuseRelaunch],
  )

  const switchAgentNodeSession = useAgentNodeSessionSwitch({ relaunchAgentNode })

  const { listAgentSessionsForNode } = useAgentNodeSessionControls()

  return {
    buildAgentNodeTitle,
    launchAgentInNode,
    reloadAgentNode,
    listAgentSessionsForNode,
    switchAgentNodeSession,
  }
}
