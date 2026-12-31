import { assertProviderInitialPrompt } from '@contexts/agent/domain/providerInitialPromptPolicy'
import { readManagedClaudeExecutionContext } from '../../../utils/managedClaudeLifecycle'
import {
  resolveAgentModel,
  resolveSelectableAgentProvider,
} from '@contexts/settings/domain/agentSettings'
import {
  clearResumeSessionBinding,
  resolveLaunchedAgentResumeBinding,
} from '../../../utils/agentResumeBinding'
import { isSameScopePath } from '@shared/utils/mountPathScope'
import { toErrorMessage, toFailureMessage } from '@app/renderer/shell/utils/format'
import { toMountBindingFailureMessage } from '../helpers'
import {
  assignAgentNodeToTaskSpace,
  clearStaleTaskLinkedAgent,
  createTaskAgentAnchor,
  findLinkedAgent,
  findTaskNode,
  findTaskSpace,
  mapNodesKeepingIdentity,
  setTaskLastError,
  type TaskActionContext,
} from './useTaskActions.agentSession.shared'
import { resolveDefaultAgentLaunchGeometry } from './agentLaunchGeometry'
import type { AgentNodeLaunchOverrides } from './useAgentNodeLifecycle.support'
import {
  buildMergedAgentLaunchEnv,
  launchWorkspaceAgentSession,
  resolveAgentExecutableOverride,
  resolveWorkspaceAgentLaunchBinding,
} from './useWorkspaceAgentLaunch.shared'

function reuseLinkedAgentForTask({
  taskNodeId,
  linkedAgentNodeId,
  taskTitle,
  requirement,
  taskDirectory,
  isTaskInSpace,
  context,
  managed,
  managedDirectory,
}: {
  taskNodeId: string
  linkedAgentNodeId: string
  taskTitle: string
  requirement: string
  taskDirectory: string
  isTaskInSpace: boolean
  context: TaskActionContext
  managed: boolean
  managedDirectory?: string | null
}): AgentNodeLaunchOverrides | null {
  const linkedAgentNode = context.readDocument().nodes.find(node => node.id === linkedAgentNodeId)
  if (!linkedAgentNode || linkedAgentNode.data.kind !== 'agent' || !linkedAgentNode.data.agent) {
    return null
  }

  assignAgentNodeToTaskSpace({
    taskNodeId,
    assignedNodeId: linkedAgentNodeId,
    context,
  })

  const now = new Date().toISOString()
  const previousDirectory = linkedAgentNode.data.agent.executionDirectory
  const agentDirectory = managed
    ? managedDirectory!
    : linkedAgentNode.data.agent.directoryMode === 'workspace'
      ? taskDirectory
      : previousDirectory
  const changesDirectory = !isSameScopePath(agentDirectory, previousDirectory)

  // The flush rides on this write: the task and its agent are published together.
  context.updateNodes(
    prevNodes =>
      mapNodesKeepingIdentity(prevNodes, node => {
        if (node.id === linkedAgentNodeId && node.data.kind === 'agent' && node.data.agent) {
          return {
            ...node,
            data: {
              ...node.data,
              title:
                node.data.titlePinnedByUser === true
                  ? node.data.title
                  : context.buildAgentNodeTitle(node.data.agent.provider, taskTitle),
              agent: {
                ...node.data.agent,
                taskId: taskNodeId,
                // Preserve the adoption image until the launch succeeds. Requested
                // prompt/directory belong to the launch, not preparatory publication.
                ...(node.data.agent.provider === 'claude-code'
                  ? {}
                  : {
                      prompt: requirement,
                      executionDirectory: agentDirectory,
                      expectedDirectory: agentDirectory,
                    }),
                launchMode: 'new',
                ...(!managed && node.data.agent.provider !== 'claude-code'
                  ? clearResumeSessionBinding()
                  : {}),
              },
              lastError: null,
            },
          }
        }

        if (node.id === taskNodeId && node.data.kind === 'task' && node.data.task) {
          return {
            ...node,
            data: {
              ...node.data,
              lastError: null,
              task: {
                ...node.data.task,
                status: 'doing',
                linkedAgentNodeId,
                lastRunAt: now,
                updatedAt: now,
              },
            },
          }
        }

        return node
      }),
    { flush: true },
  )

  return {
    prompt: requirement,
    executionDirectory: agentDirectory,
    expectedDirectory: agentDirectory,
    // In another folder, or in a Space, it starts where the task is, not where this window ran
    // before: the same path can be on two computers.
    ...(!managed && (changesDirectory || isTaskInSpace) ? { workerBinding: null } : {}),
  }
}

export async function runTaskAgentAction(
  taskNodeId: string,
  context: TaskActionContext,
): Promise<void> {
  const taskNode = findTaskNode(taskNodeId, context.readDocument)
  if (!taskNode) {
    return
  }

  const requirement = taskNode.data.task.requirement.trim()
  if (requirement.length === 0) {
    setTaskLastError({
      taskNodeId,
      message: context.t('messages.taskRequirementRequired'),
      updateNodes: context.updateNodes,
    })
    return
  }

  const preflight = () => {
    // Read again each time it runs: the second run follows an await.
    const linked = findLinkedAgent(taskNode, context.readDocument)
    try {
      assertProviderInitialPrompt(
        linked?.data.agent?.provider ??
          resolveSelectableAgentProvider(context.agentSettings.defaultProvider),
        requirement,
      )
      return true
    } catch (error) {
      setTaskLastError({
        taskNodeId,
        message: toErrorMessage(error),
        updateNodes: context.updateNodes,
      })
      return false
    }
  }
  if (!preflight()) {
    return
  }

  const taskSpace = findTaskSpace(taskNodeId, context.readDocument)

  const linkedAgentNodeId = taskNode.data.task.linkedAgentNodeId
  const linked = context.readDocument().nodes.find(node => node.id === linkedAgentNodeId)
  let owned
  try {
    owned = linkedAgentNodeId
      ? await readManagedClaudeExecutionContext(linkedAgentNodeId, linked?.data.agent?.provider)
      : null
  } catch (error) {
    setTaskLastError({
      taskNodeId,
      message: toErrorMessage(error),
      updateNodes: context.updateNodes,
    })
    return
  }

  const resolveBinding = (updateSpaces: TaskActionContext['updateSpaces'] | undefined) =>
    resolveWorkspaceAgentLaunchBinding({
      workspaceId: context.workspaceId,
      workspacePath: context.workspacePath,
      targetSpace: taskSpace,
      updateSpaces,
    })
  let initialBinding: Awaited<ReturnType<typeof resolveBinding>>
  try {
    initialBinding = await resolveBinding(owned ? undefined : context.updateSpaces)
  } catch (error) {
    setTaskLastError({
      taskNodeId,
      message: toMountBindingFailureMessage(error, context.t),
      updateNodes: context.updateNodes,
    })
    return
  }
  const { mountId, executionDirectory: taskDirectory } = initialBinding
  if (linkedAgentNodeId) {
    // Binding resolution awaited above: inspect the current provider again before publication.
    if (!preflight()) {
      return
    }
    if (owned && taskDirectory !== owned.executionDirectory) {
      setTaskLastError({
        taskNodeId,
        message: context.t('messages.managedAgentDirectoryConflict'),
        updateNodes: context.updateNodes,
      })
      return
    }
    const reused = reuseLinkedAgentForTask({
      managed: Boolean(owned),
      managedDirectory: owned?.executionDirectory,
      taskNodeId,
      linkedAgentNodeId,
      taskTitle: taskNode.data.title,
      requirement,
      taskDirectory,
      isTaskInSpace: taskSpace !== null,
      context,
    })

    if (reused) {
      await context.launchAgentInNode(linkedAgentNodeId, 'new', reused)
      return
    }

    clearStaleTaskLinkedAgent({
      taskNodeId,
      updateNodes: context.updateNodes,
      flush: true,
    })
  }

  const provider = resolveSelectableAgentProvider(context.agentSettings.defaultProvider)
  const model = resolveAgentModel(context.agentSettings, provider)
  const executablePathOverride = resolveAgentExecutableOverride(context.agentSettings, provider)
  const launchGeometry = resolveDefaultAgentLaunchGeometry({
    bucket: context.agentSettings.standardWindowSizeBucket,
    provider,
    terminalFontSize: context.agentSettings.terminalFontSize,
    terminalDisplayMetrics: context.terminalDisplayMetrics,
  })
  const mergedEnv = buildMergedAgentLaunchEnv(
    context.agentSettings,
    provider,
    context.environmentVariables,
  )

  try {
    const canvasNodeId = crypto.randomUUID()
    const launched = await launchWorkspaceAgentSession({
      canvasNodeId,
      workspaceId: context.workspaceId,
      spaceId: taskSpace?.id,
      mountId,
      workspacePath: context.workspacePath,
      executionDirectory: taskDirectory,
      prompt: requirement,
      provider,
      mode: 'new',
      model,
      executablePathOverride,
      mergedEnv,
      agentSettings: context.agentSettings,
      launchGeometry,
      retryResolveMountBinding: async failedMountId => {
        const nextBinding = await resolveBinding(context.updateSpaces)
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
      title: context.buildAgentNodeTitle(provider, taskNode.data.title),
      anchor: createTaskAgentAnchor(taskNode),
      kind: 'agent',
      placement: {
        targetSpaceRect: taskSpace?.rect ?? null,
        preferredDirection: 'right',
      },
      agent: {
        provider,
        prompt: requirement,
        model,
        effectiveModel: launched.effectiveModel,
        launchMode: 'new',
        ...resolveLaunchedAgentResumeBinding(provider, 'new', launched.resumeSessionId),
        executionDirectory: launched.executionDirectory,
        expectedDirectory: launched.executionDirectory,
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
              task: {
                ...node.data.task,
                status: 'doing',
                linkedAgentNodeId: createdAgentNode.id,
                lastRunAt: now,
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
        context.t('messages.agentLaunchFailed', { message }),
      ),
      updateNodes: context.updateNodes,
      flush: true,
    })
  }
}
