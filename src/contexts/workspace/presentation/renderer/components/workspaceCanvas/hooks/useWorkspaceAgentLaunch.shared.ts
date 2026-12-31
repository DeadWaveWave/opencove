import { isAppErrorDescriptor } from '@shared/errors/appError'
import type { LaunchRequest } from '@contexts/space/application'
import { resolveWindowLaunchLocation } from './spaceMountLaunchContext'
import { prepareManagedClaudeCreationIntent } from '../../../utils/managedClaudeCreation'
import {
  ABSENT_MANAGED_CLAUDE_BINDING,
  type ManagedClaudeLifecycleReceipt,
} from '@shared/contracts/managedClaudeLaunch'
import { toFileUri } from '@contexts/filesystem/domain'
import {
  resolveAgentExecutablePathOverride,
  resolveAgentLaunchEnv,
  type AgentProvider,
  type AgentSettings,
} from '@contexts/settings/domain/agentSettings'
import type { LaunchAgentSessionResult, TerminalRuntimeKind } from '@shared/contracts/dto'
import type { WorkspaceSpaceState } from '../../../types'
import type { NodeWorkerBinding } from '@shared/types/nodeWorkerBinding'
import type { CanvasDocumentCommands } from '../../../store/canvasStoreContext'
import {
  resolveControlSurfaceInvoke,
  shouldUseControlSurfacePlainRuntime,
} from './useWorkspaceRuntimeLaunchRouting'

export interface WorkspaceAgentLaunchBinding {
  mountId: string | null
  executionDirectory: string
}

export interface WorkspaceAgentSessionLaunchResult {
  managedClaudeLifecycle?: ManagedClaudeLifecycleReceipt
  sessionId: string
  resumeSessionId: string | null
  profileId: string | null
  runtimeKind: TerminalRuntimeKind | undefined
  effectiveModel: string | null
  executionDirectory: string
  workerBinding: NodeWorkerBinding
}

export function buildMergedAgentLaunchEnv(
  agentSettings: AgentSettings,
  provider: AgentProvider,
  environmentVariables?: Record<string, string>,
): Record<string, string> {
  const env = resolveAgentLaunchEnv(agentSettings, provider)

  if (!environmentVariables || Object.keys(environmentVariables).length === 0) {
    return env
  }

  return { ...env, ...environmentVariables }
}

export function resolveAgentExecutableOverride(
  agentSettings: AgentSettings,
  provider: AgentProvider,
): string | null {
  return resolveAgentExecutablePathOverride(agentSettings, provider)
}

/** The location of an agent session, for every way to start one: new, reload, resume and restart. */
export async function resolveWorkspaceAgentLaunchBinding({
  workspaceId,
  workspacePath,
  targetSpace,
  previousRun = null,
  ownedBinding = null,
  updateSpaces,
}: {
  workspaceId: string
  workspacePath: string
  targetSpace: WorkspaceSpaceState | null
  /** Set for a session that goes on from another one: a reload, a resume, a session beside it. */
  previousRun?: LaunchRequest['previousRun']
  /** Where a conversation belongs that the Worker owns: no location of now moves it. */
  ownedBinding?: NodeWorkerBinding | null
  updateSpaces?: CanvasDocumentCommands['updateSpaces']
}): Promise<WorkspaceAgentLaunchBinding> {
  if (ownedBinding && previousRun) {
    return { mountId: ownedBinding.mountId, executionDirectory: previousRun.directory }
  }
  const location = await resolveWindowLaunchLocation({
    workspaceId,
    workspacePath,
    space: targetSpace,
    previousRun,
    // The mount query has answered by then: the recipe maps the Spaces the store holds when it
    // runs, and the flush rides on the write.
    commitSpaceRepair: updateSpaces ? recipe => updateSpaces(recipe, { flush: true }) : undefined,
  })
  return {
    mountId: location.mount?.mountId ?? null,
    executionDirectory: location.workingDirectory,
  }
}

export async function launchWorkspaceAgentSession({
  canvasNodeId,
  workspaceId,
  spaceId,
  mountId,
  workspacePath,
  executionDirectory,
  prompt,
  provider,
  mode,
  model,
  resumeSessionId = null,
  executablePathOverride,
  mergedEnv,
  agentSettings,
  launchGeometry,
  retryResolveMountBinding,
}: {
  canvasNodeId?: string
  workspaceId?: string
  spaceId?: string
  mountId: string | null
  workspacePath: string
  executionDirectory: string
  prompt: string
  provider: AgentProvider
  mode: 'new' | 'resume'
  model: string | null
  resumeSessionId?: string | null
  executablePathOverride?: string | null
  mergedEnv: Record<string, string>
  agentSettings: Pick<
    AgentSettings,
    'agentFullAccess' | 'codexReuseRunningAppServer' | 'defaultTerminalProfileId'
  >
  launchGeometry: { terminalGeometry: { cols: number; rows: number } }
  retryResolveMountBinding?: (failedMountId: string) => Promise<WorkspaceAgentLaunchBinding | null>
}): Promise<WorkspaceAgentSessionLaunchResult> {
  const intent = await prepareManagedClaudeCreationIntent(
    provider === 'claude-code' && canvasNodeId
      ? mode === 'new'
        ? { kind: 'launchNew' as const, expected: ABSENT_MANAGED_CLAUDE_BINDING }
        : {
            kind: 'resumeConversation' as const,
            resumeSessionId: resumeSessionId!,
            expected: ABSENT_MANAGED_CLAUDE_BINDING,
          }
      : undefined,
  )
  const invokeLaunchInMount = async (
    nextMountId: string,
    nextExecutionDirectory: string,
  ): Promise<LaunchAgentSessionResult> => {
    const cwd = nextExecutionDirectory.trim()
    const cwdUri = cwd.length > 0 ? toFileUri(cwd) : null
    return await window.opencoveApi.controlSurface.invoke<LaunchAgentSessionResult>({
      kind: 'command',
      id: 'session.launchAgentInMount',
      clientFeatures: { managedClaudeResumeBindingV1: true },
      payload: {
        ...(intent ? { intent } : {}),
        canvasNodeId,
        workspaceId,
        spaceId,
        mountId: nextMountId,
        cwdUri,
        prompt,
        provider,
        mode,
        model,
        resumeSessionId: mode === 'resume' ? resumeSessionId : null,
        ...(executablePathOverride ? { executablePathOverride } : {}),
        ...(Object.keys(mergedEnv).length > 0 ? { env: mergedEnv } : {}),
        agentFullAccess: agentSettings.agentFullAccess,
        codexReuseRunningAppServer: agentSettings.codexReuseRunningAppServer,
        cols: launchGeometry.terminalGeometry.cols,
        rows: launchGeometry.terminalGeometry.rows,
      },
    })
  }

  if (mountId) {
    let launchMountId = mountId
    let launchExecutionDirectory = executionDirectory

    try {
      const launched = await invokeLaunchInMount(launchMountId, launchExecutionDirectory)
      return {
        managedClaudeLifecycle: launched.managedClaudeLifecycle,
        sessionId: launched.sessionId,
        resumeSessionId: launched.resumeSessionId ?? null,
        profileId: launched.profileId ?? null,
        runtimeKind: launched.runtimeKind ?? undefined,
        effectiveModel: launched.effectiveModel,
        executionDirectory: launched.executionContext.workingDirectory,
        workerBinding: {
          endpointId: launched.executionContext.endpoint.endpointId,
          mountId: launched.executionContext.mountId,
        },
      }
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
      const details =
        error && typeof error === 'object' && 'details' in error
          ? (error.details as { managedClaudeLaunch?: boolean; phase?: string; reason?: string })
          : undefined
      if (
        !isAppErrorDescriptor(error) ||
        code.startsWith('agent.managed_launch_') ||
        // Only explicit pre-spawn rejection evidence permits an automatic mount repair.
        !(
          details?.managedClaudeLaunch === true &&
          details.phase === 'beforeSpawn' &&
          details.reason === 'mountUnavailable'
        ) ||
        !retryResolveMountBinding
      ) {
        throw error
      }

      const nextBinding = await retryResolveMountBinding(launchMountId)
      if (
        !nextBinding?.mountId ||
        (nextBinding.mountId === launchMountId &&
          nextBinding.executionDirectory === launchExecutionDirectory)
      ) {
        throw error
      }

      launchMountId = nextBinding.mountId
      launchExecutionDirectory = nextBinding.executionDirectory

      const launched = await invokeLaunchInMount(launchMountId, launchExecutionDirectory)
      return {
        managedClaudeLifecycle: launched.managedClaudeLifecycle,
        sessionId: launched.sessionId,
        resumeSessionId: launched.resumeSessionId ?? null,
        profileId: launched.profileId ?? null,
        runtimeKind: launched.runtimeKind ?? undefined,
        effectiveModel: launched.effectiveModel,
        executionDirectory: launched.executionContext.workingDirectory,
        workerBinding: {
          endpointId: launched.executionContext.endpoint.endpointId,
          mountId: launched.executionContext.mountId,
        },
      }
    }
  }

  const controlSurfaceInvoke = resolveControlSurfaceInvoke()
  if (
    controlSurfaceInvoke &&
    (canvasNodeId || shouldUseControlSurfacePlainRuntime({ workspacePath, executionDirectory }))
  ) {
    const launched = await controlSurfaceInvoke<LaunchAgentSessionResult>({
      kind: 'command',
      id: 'session.launchAgent',
      clientFeatures: { managedClaudeResumeBindingV1: true },
      payload: {
        ...(intent ? { intent } : {}),
        canvasNodeId,
        workspaceId,
        spaceId,
        cwd: executionDirectory,
        prompt,
        provider,
        mode,
        model,
        resumeSessionId: mode === 'resume' ? resumeSessionId : null,
        ...(executablePathOverride ? { executablePathOverride } : {}),
        ...(Object.keys(mergedEnv).length > 0 ? { env: mergedEnv } : {}),
        agentFullAccess: agentSettings.agentFullAccess,
        codexReuseRunningAppServer: agentSettings.codexReuseRunningAppServer,
        cols: launchGeometry.terminalGeometry.cols,
        rows: launchGeometry.terminalGeometry.rows,
      },
    })

    return {
      managedClaudeLifecycle: launched.managedClaudeLifecycle,
      sessionId: launched.sessionId,
      resumeSessionId: launched.resumeSessionId ?? null,
      profileId: launched.profileId ?? null,
      runtimeKind: launched.runtimeKind ?? undefined,
      effectiveModel: launched.effectiveModel,
      executionDirectory: launched.executionContext.workingDirectory,
      workerBinding: {
        endpointId: launched.executionContext.endpoint.endpointId,
        mountId: launched.executionContext.mountId,
      },
    }
  }

  const launched = await window.opencoveApi.agent.launch({
    clientFeatures: { managedClaudeResumeBindingV1: true },
    ...(intent ? { intent } : {}),
    canvasNodeId,
    workspaceId,
    spaceId,
    provider,
    cwd: executionDirectory,
    profileId: agentSettings.defaultTerminalProfileId,
    prompt,
    mode,
    model,
    resumeSessionId: mode === 'resume' ? resumeSessionId : null,
    ...(executablePathOverride ? { executablePathOverride } : {}),
    ...(Object.keys(mergedEnv).length > 0 ? { env: mergedEnv } : {}),
    agentFullAccess: agentSettings.agentFullAccess,
    codexReuseRunningAppServer: agentSettings.codexReuseRunningAppServer,
    cols: launchGeometry.terminalGeometry.cols,
    rows: launchGeometry.terminalGeometry.rows,
  })

  return {
    managedClaudeLifecycle: launched.managedClaudeLifecycle,
    sessionId: launched.sessionId,
    resumeSessionId: launched.resumeSessionId ?? null,
    profileId: launched.profileId ?? null,
    runtimeKind: launched.runtimeKind,
    effectiveModel: launched.effectiveModel,
    executionDirectory,
    workerBinding: { endpointId: 'local', mountId: null },
  }
}
