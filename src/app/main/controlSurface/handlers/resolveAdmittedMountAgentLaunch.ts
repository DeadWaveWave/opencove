import type { LaunchAgentSessionInMountInput } from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import type { TerminalSpawnAdmission } from '../../../../contexts/terminal/application/TerminalRuntimeAvailability'
import type { ControlSurfaceContext } from '../types'
import type { WorkerTopologyStore } from '../topology/topologyStore'
import { mountUriPath } from '../topology/fileUriScope'
import { logAgentLaunchInfo } from '../../../../shared/diagnostics/agentLaunchRuntimeDiagnostics'
import { fenceMountUriOrThrow } from './filesystemMountSupport'

type MountTarget = NonNullable<Awaited<ReturnType<WorkerTopologyStore['resolveMountTarget']>>>

export async function resolveAdmittedMountAgentLaunch(input: {
  ctx: ControlSurfaceContext
  payload: LaunchAgentSessionInMountInput
  topology: WorkerTopologyStore
  admission: TerminalSpawnAdmission
}): Promise<{ target: MountTarget; cwd: string; mode: 'new' | 'resume' }> {
  const { ctx, payload } = input
  logAgentLaunchInfo(
    'control-surface-mount-received',
    'Control surface received session.launchAgentInMount.',
    {
      mountId: payload.mountId,
      provider: payload.provider ?? null,
      mode: payload.mode ?? 'new',
      cwdUriPresent: !!payload.cwdUri,
      promptLength: payload.prompt.length,
      resumeSessionIdPresent: !!payload.resumeSessionId,
      executablePathOverridePresent: !!payload.executablePathOverride,
      agentFullAccess: payload.agentFullAccess ?? null,
      codexReuseRunningAppServer: payload.codexReuseRunningAppServer ?? null,
      cols: payload.cols ?? null,
      rows: payload.rows ?? null,
    },
  )

  const target = await input.topology.resolveMountTarget({ mountId: payload.mountId })
  if (!target) {
    throw createAppError('common.invalid_input', {
      debugMessage: `Unknown mountId: ${payload.mountId}`,
    })
  }
  input.admission.assertSpawnAllowed(target.projectId, ctx.terminalRecoverySpawnScope)

  const cwdUri = await fenceMountUriOrThrow({
    topology: input.topology,
    target,
    uri: payload.cwdUri ?? target.rootUri,
    label: 'session.launchAgentInMount cwdUri',
  })

  return {
    target,
    cwd: mountUriPath(cwdUri, 'session.launchAgentInMount cwdUri'),
    mode: payload.mode ?? 'new',
  }
}
