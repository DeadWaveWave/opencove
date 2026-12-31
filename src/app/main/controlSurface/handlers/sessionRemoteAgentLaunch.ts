import type { ControlSurfaceContext } from '../types'
import type {
  LaunchAgentSessionInMountInput,
  LaunchAgentSessionResult,
} from '../../../../shared/contracts/dto'
import type { registerSessionLaunchAgentInMountHandler } from './sessionLaunchAgentInMountHandler'
import type { resolveAdmittedMountAgentLaunch } from './resolveAdmittedMountAgentLaunch'
import { assertNoManagedClaudeRemoteLaunch } from '../managedClaudeLaunchRuntime'
import { invokeRemoteWorker, startedRemoteSessionId } from '../remote/invokeRemoteWorker'
import { createAppError, toAppErrorDescriptor } from '../../../../shared/errors/appError'
import { publicTerminalSpawnError } from '../../../../shared/errors/terminalSpawnError'
import { toLocalAgentLaunchInput } from './sessionLaunchPayloadSupport'
import { resolveRemoteAgentLaunchSettings } from './agentLaunchEnvironment'
import { getPublicTerminalSpawnCommand, resolveExecutionContextDto } from './sessionLaunchSupport'
import {
  logAgentLaunchInfo,
  logAgentLaunchError,
} from '../../../../shared/diagnostics/agentLaunchRuntimeDiagnostics'

export async function launchRemoteAgentInMount({
  ctx,
  payload,
  target,
  cwd,
  mode,
  deps,
}: {
  ctx: ControlSurfaceContext
  payload: LaunchAgentSessionInMountInput
  target: Awaited<ReturnType<typeof resolveAdmittedMountAgentLaunch>>['target']
  cwd: string
  mode: 'new' | 'resume'
  deps: Parameters<typeof registerSessionLaunchAgentInMountHandler>[1]
}): Promise<LaunchAgentSessionResult> {
  assertNoManagedClaudeRemoteLaunch()
  logAgentLaunchInfo(
    'control-surface-mount-remote-forward-start',
    'Forwarding agent launch to remote endpoint.',
    {
      mountId: payload.mountId,
      endpointId: target.endpointId,
      targetRootPath: target.rootPath,
      cwd,
      provider: payload.provider ?? null,
      mode,
      executablePathOverridePresent: !!payload.executablePathOverride,
      cols: payload.cols ?? null,
      rows: payload.rows ?? null,
    },
  )
  const endpoint = await deps.topology.resolveRemoteEndpointConnection(target.endpointId)
  if (!endpoint) {
    throw createAppError('worker.unavailable', {
      debugMessage: `Remote endpoint unavailable: ${target.endpointId}`,
    })
  }
  const remoteInput = await resolveRemoteAgentLaunchSettings(ctx, payload, deps)
  ctx.assertActive?.()
  // Approving a folder again changes nothing, and until it is answered no agent was asked for.
  await invokeRemoteWorker(
    endpoint,
    { kind: 'command', id: 'workspace.approveRoot', payload: { path: target.rootPath } },
    { idempotent: true },
  )
  ctx.assertActive?.()
  const launched = await invokeRemoteWorker<LaunchAgentSessionResult>(endpoint, {
    kind: 'command',
    id: 'session.launchAgent',
    payload: toLocalAgentLaunchInput(remoteInput, cwd, mode),
  }).catch((error: unknown) => {
    const { code, debugMessage } = toAppErrorDescriptor(error, 'agent.launch_failed')
    logAgentLaunchError(
      'control-surface-mount-remote-launch-failed',
      'Remote endpoint did not confirm the agent launch.',
      {
        mountId: payload.mountId,
        endpointId: target.endpointId,
        provider: payload.provider ?? null,
        mode,
        errorName: code,
        errorMessage: debugMessage ?? null,
        errorStack: null,
      },
    )
    throw publicTerminalSpawnError(error, 'agent.launch_failed')
  })
  const remoteSessionId = startedRemoteSessionId('session.launchAgent', launched)
  const remoteResult = { ...launched, ...getPublicTerminalSpawnCommand(launched) }

  const homeSessionId = deps.ptyRuntime.registerRemoteSession({
    endpointId: target.endpointId,
    remoteSessionId,
  })
  logAgentLaunchInfo(
    'control-surface-mount-remote-session-registered',
    'Registered remote agent session in home runtime.',
    {
      mountId: payload.mountId,
      endpointId: target.endpointId,
      remoteSessionId,
      homeSessionId,
      provider: remoteResult.provider,
      command: remoteResult.command,
      argCount: remoteResult.args.length,
      cols: payload.cols ?? 80,
      rows: payload.rows ?? 24,
    },
  )

  deps.ptyStreamHub.registerSessionMetadata({
    sessionId: homeSessionId,
    kind: 'agent',
    startedAt: remoteResult.startedAt,
    cwd: remoteResult.executionContext.workingDirectory,
    command: remoteResult.command,
    args: remoteResult.args,
    cols: payload.cols ?? 80,
    rows: payload.rows ?? 24,
  })

  const executionContext = resolveExecutionContextDto(
    remoteResult.executionContext.workingDirectory,
    {
      projectId: remoteResult.executionContext.projectId,
      spaceId: remoteResult.executionContext.spaceId,
      mountId: payload.mountId,
      targetId: target.targetId,
      endpointId: target.endpointId,
      endpointKind: 'remote_worker',
      targetRootPath: target.rootPath,
      targetRootUri: target.rootUri,
      scopeRootPath: target.rootPath,
      scopeRootUri: target.rootUri,
    },
  )

  const startedAtMs = Date.parse(remoteResult.startedAt)

  deps.sessions.set(homeSessionId, {
    sessionId: homeSessionId,
    provider: remoteResult.provider,
    startedAt: remoteResult.startedAt,
    cwd: remoteResult.executionContext.workingDirectory,
    prompt: payload.prompt,
    model: payload.model ?? null,
    effectiveModel: remoteResult.effectiveModel ?? null,
    executionContext,
    resumeSessionId: remoteResult.resumeSessionId ?? null,
    startedAtMs: Number.isFinite(startedAtMs) ? startedAtMs : Date.now(),
    command: remoteResult.command,
    args: remoteResult.args,
    route: {
      kind: 'remote',
      endpointId: target.endpointId,
      remoteSessionId,
    },
  })

  return {
    ...remoteResult,
    sessionId: homeSessionId,
    executionContext,
  }
}
