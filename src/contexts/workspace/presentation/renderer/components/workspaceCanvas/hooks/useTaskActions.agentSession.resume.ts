import { isResumableTaskAgentSession } from '@contexts/workspace/domain/taskAgentSessionRecord'
import { toFailureMessage } from '@app/renderer/shell/utils/format'
import { toMountBindingFailureMessage } from '../helpers'
import {
  assignAgentNodeToTaskSpace,
  createTaskAgentAnchor,
  findLinkedAgent,
  findTaskNode,
  findTaskSpace,
  mapNodesKeepingIdentity,
  setTaskLastError,
  type ResumeTaskAgentSessionContext,
} from './useTaskActions.agentSession.shared'
import { resolveDefaultAgentLaunchGeometry } from './agentLaunchGeometry'
import {
  buildMergedAgentLaunchEnv,
  launchWorkspaceAgentSession,
  resolveAgentExecutableOverride,
  resolveWorkspaceAgentLaunchBinding,
} from './useWorkspaceAgentLaunch.shared'

export async function resumeTaskAgentSessionAction(
  taskNodeId: string,
  recordId: string,
  context: ResumeTaskAgentSessionContext,
): Promise<void> {
  const taskNode = findTaskNode(taskNodeId, context.readDocument)
  if (!taskNode) {
    return
  }

  if (findLinkedAgent(taskNode, context.readDocument)) {
    setTaskLastError({
      taskNodeId,
      message: context.t('messages.taskLinkedAgentWindowOpen'),
      updateNodes: context.updateNodes,
      flush: true,
    })
    return
  }

  const record = (taskNode.data.task.agentSessions ?? []).find(item => item.id === recordId)
  if (!record) {
    return
  }

  if (!isResumableTaskAgentSession(record)) {
    setTaskLastError({
      taskNodeId,
      message: context.t('messages.taskResumeSessionMissing'),
      updateNodes: context.updateNodes,
      flush: true,
    })
    return
  }

  const taskSpace = findTaskSpace(taskNodeId, context.readDocument)
  const taskDirectory =
    taskSpace && taskSpace.directoryPath.trim().length > 0
      ? taskSpace.directoryPath.trim()
      : context.workspacePath

  const resolveBinding = () =>
    resolveWorkspaceAgentLaunchBinding({
      workspaceId: context.workspaceId,
      workspacePath: context.workspacePath,
      targetSpace: taskSpace,
      previousRun: { directory: record.boundDirectory },
      updateSpaces: context.updateSpaces,
    })
  let initialBinding: Awaited<ReturnType<typeof resolveBinding>>
  try {
    initialBinding = await resolveBinding()
  } catch (error) {
    setTaskLastError({
      taskNodeId,
      message: toMountBindingFailureMessage(error, context.t),
      updateNodes: context.updateNodes,
      flush: true,
    })
    return
  }

  const executablePathOverride = resolveAgentExecutableOverride(
    context.agentSettings,
    record.provider,
  )
  const mergedEnv = buildMergedAgentLaunchEnv(
    context.agentSettings,
    record.provider,
    context.environmentVariables,
  )
  const launchGeometry = resolveDefaultAgentLaunchGeometry({
    bucket: context.agentSettings.standardWindowSizeBucket,
    provider: record.provider,
    terminalFontSize: context.agentSettings.terminalFontSize,
    terminalDisplayMetrics: context.terminalDisplayMetrics,
  })

  try {
    const canvasNodeId = crypto.randomUUID()
    const launched = await launchWorkspaceAgentSession({
      canvasNodeId,
      workspaceId: context.workspaceId,
      spaceId: taskSpace?.id,
      mountId: initialBinding.mountId,
      workspacePath: context.workspacePath,
      executionDirectory: initialBinding.executionDirectory,
      prompt: record.prompt,
      provider: record.provider,
      mode: 'resume',
      model: record.model,
      resumeSessionId: record.resumeSessionId,
      executablePathOverride,
      mergedEnv,
      agentSettings: context.agentSettings,
      launchGeometry,
      retryResolveMountBinding: async failedMountId => {
        const nextBinding = await resolveBinding()
        return nextBinding.mountId && nextBinding.mountId !== failedMountId ? nextBinding : null
      },
    })

    const createdAgentNode = await context.createNodeForSession({
      nodeId: canvasNodeId,
      sessionId: launched.sessionId,
      ...(launched.managedClaudeLifecycle
        ? { managedClaudeLifecycle: launched.managedClaudeLifecycle }
        : {}),
      profileId: launched.profileId,
      runtimeKind: launched.runtimeKind,
      terminalGeometry: launchGeometry.terminalGeometry,
      // The bucket the launch geometry above was sized from: read once, when the action started.
      standardWindowSizeBucket: context.agentSettings.standardWindowSizeBucket,
      workerBinding: launched.workerBinding,
      title: context.buildAgentNodeTitle(record.provider, taskNode.data.title),
      anchor: createTaskAgentAnchor(taskNode),
      kind: 'agent',
      placement: {
        targetSpaceRect: taskSpace?.rect ?? null,
        preferredDirection: 'right',
      },
      agent: {
        provider: record.provider,
        prompt: record.prompt,
        model: record.model,
        effectiveModel: launched.effectiveModel,
        launchMode: 'resume',
        ...(launched.managedClaudeLifecycle?.binding.tuple ?? {
          resumeSessionId: record.resumeSessionId,
          resumeSessionIdVerified: true,
        }),
        executionDirectory: launched.executionDirectory,
        expectedDirectory: initialBinding.mountId ? launched.executionDirectory : taskDirectory,
        directoryMode: 'workspace',
        customDirectory: null,
        shouldCreateDirectory: false,
        taskId: taskNodeId,
      },
    })

    if (!createdAgentNode) {
      return
    }

    assignAgentNodeToTaskSpace({
      taskNodeId,
      assignedNodeId: createdAgentNode.id,
      context,
    })

    const now = new Date().toISOString()
    context.updateNodes(
      prevNodes =>
        mapNodesKeepingIdentity(prevNodes, node => {
          if (node.id !== taskNodeId || node.data.kind !== 'task' || !node.data.task) {
            return node
          }

          return {
            ...node,
            data: {
              ...node.data,
              lastError: null,
              task: {
                ...node.data.task,
                status: 'doing',
                linkedAgentNodeId: createdAgentNode.id,
                lastRunAt: now,
                agentSessions: (node.data.task.agentSessions ?? []).map(session =>
                  session.id === recordId
                    ? {
                        ...session,
                        lastRunAt: now,
                        // The root canvas has no folder of its own to name: where it ran is said.
                        lastDirectory:
                          launched.managedClaudeLifecycle || !taskSpace
                            ? launched.executionDirectory
                            : taskDirectory,
                        ...(launched.managedClaudeLifecycle?.binding.tuple ?? {
                          resumeSessionId: session.resumeSessionId,
                          resumeSessionIdVerified: true,
                        }),
                      }
                    : session,
                ),
                updatedAt: now,
              },
            },
          }
        }),
      { flush: true },
    )
  } catch (error) {
    setTaskLastError({
      taskNodeId,
      message: toFailureMessage(error, message =>
        context.t('messages.agentResumeFailed', { message }),
      ),
      updateNodes: context.updateNodes,
      flush: true,
    })
  }
}
