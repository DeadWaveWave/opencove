import { logAgentLaunchInfo } from '../../../../shared/diagnostics/agentLaunchRuntimeDiagnostics'
import { composeTerminalSpawnGuard } from './terminalAgentActivitySpawn'
import { toFileUri } from '../../../../contexts/filesystem/domain'
import { resolveLaunchLocation } from '../../../../contexts/space/application'
import { resolveSpaceMountContext } from '../../../../contexts/space/application/resolveSpaceMountContext'
import type { MountDto, SpawnTerminalResult } from '../../../../shared/contracts/dto'
import {
  isRemoteNodeWorkerBinding,
  type NodeWorkerBinding,
} from '../../../../shared/types/nodeWorkerBinding'
import { createTerminalSpawnApplicationError } from '../../../../shared/errors/terminalSpawnError'
import { isAllocateProjectPlaceholderPath } from '../../../../shared/utils/projectPlaceholderPath'
import type { ControlSurface } from '../controlSurface'
import type { ControlSurfaceContext } from '../types'
import { invokeCommand } from './sessionPrepareOrReviveShared'
import {
  withManagedClaudeFallback,
  noteManagedClaudeRuntimeCreated,
} from '../managedClaudeLaunchRuntime'
import type { PtyGeometry } from './sessionPrepareOrReviveGeometry'
import type {
  NormalizedPersistedSpace,
  NormalizedPersistedNode,
  NormalizedPersistedWorkspace,
} from './sessionPrepareOrReviveShared'

export type PrepareOrReviveLaunchContext =
  | {
      resolution: 'resolved' | 'unresolved_remote'
      mountId: string | null
      endpointId: string
      workerBinding: NodeWorkerBinding
      workingDirectory: string
      reason: string
    }
  /**
   * A node with no binding of its own whose folder no location holds: in a Space bound to a Worker,
   * or outside every Space in a project without a local folder. The Worker may be fine, so this is
   * not `unresolved_remote`; it carries no `workerBinding` because nothing may be written onto the
   * node for it.
   */
  | {
      resolution: 'outside_mount'
      workingDirectory: string
      reason: 'space_outside_worker_mount' | 'directory_outside_worker_mount'
    }

async function listWorkspaceMounts(options: {
  controlSurface: ControlSurface
  ctx: ControlSurfaceContext
  workspaceId: string
}): Promise<MountDto[] | null> {
  try {
    const result = await options.controlSurface.invoke(options.ctx, {
      kind: 'query',
      id: 'mount.list',
      payload: { projectId: options.workspaceId },
    })

    if (result.ok === false) {
      return null
    }

    const value = result.value as { mounts?: unknown }
    return Array.isArray(value.mounts) ? (value.mounts as MountDto[]) : []
  } catch {
    return null
  }
}

function logLocalWorkerDecision(options: {
  nodeId: string
  workspaceId: string
  mountId: string | null
  reason: string
}): void {
  logAgentLaunchInfo(
    'session-recovery-selected-local-worker',
    'Session recovery selected the local worker.',
    {
      nodeId: options.nodeId,
      workspaceId: options.workspaceId,
      mountId: options.mountId,
      reason: options.reason,
    },
  )
}

function resolvedContext(options: {
  nodeId: string
  workspaceId: string
  mountId: string | null
  endpointId: string
  workingDirectory: string
  reason: string
}): PrepareOrReviveLaunchContext {
  if (options.endpointId === 'local') {
    logLocalWorkerDecision(options)
  }

  return {
    resolution: 'resolved',
    mountId: options.mountId,
    endpointId: options.endpointId,
    workerBinding: {
      endpointId: options.endpointId,
      mountId: options.mountId,
    },
    workingDirectory: options.workingDirectory,
    reason: options.reason,
  }
}

export async function resolvePrepareOrReviveLaunchContext(options: {
  controlSurface: ControlSurface
  ctx: ControlSurfaceContext
  workspace: NormalizedPersistedWorkspace
  node: NormalizedPersistedNode
  space: NormalizedPersistedSpace | null
  cwd: string
}): Promise<PrepareOrReviveLaunchContext> {
  const nodeBinding = options.node.workerBinding
  if (nodeBinding) {
    if (nodeBinding.endpointId === 'local' && !nodeBinding.mountId) {
      return resolvedContext({
        nodeId: options.node.id,
        workspaceId: options.workspace.id,
        mountId: null,
        endpointId: 'local',
        workingDirectory: options.cwd,
        reason: 'node_binding_local',
      })
    }

    const mounts = await listWorkspaceMounts({
      controlSurface: options.controlSurface,
      ctx: options.ctx,
      workspaceId: options.workspace.id,
    })
    const boundMount = mounts?.find(mount => mount.mountId === nodeBinding.mountId) ?? null
    if (boundMount && boundMount.endpointId === nodeBinding.endpointId) {
      return resolvedContext({
        nodeId: options.node.id,
        workspaceId: options.workspace.id,
        mountId: boundMount.mountId,
        endpointId: boundMount.endpointId,
        workingDirectory: options.cwd,
        reason: 'node_binding_mount',
      })
    }

    if (isRemoteNodeWorkerBinding(nodeBinding)) {
      return {
        resolution: 'unresolved_remote',
        mountId: nodeBinding.mountId,
        endpointId: nodeBinding.endpointId,
        workerBinding: nodeBinding,
        workingDirectory: options.cwd,
        reason: mounts === null ? 'mount_query_failed' : 'bound_mount_unresolved',
      }
    }

    return resolvedContext({
      nodeId: options.node.id,
      workspaceId: options.workspace.id,
      mountId: null,
      endpointId: 'local',
      workingDirectory: options.cwd,
      reason: 'local_binding_mount_unresolved',
    })
  }

  if (
    !options.space &&
    isAllocateProjectPlaceholderPath(options.workspace.path, options.workspace.id)
  ) {
    // It has no folder on this computer to start in: the locations decide, as for a reload.
    const location = resolveLaunchLocation({
      projectId: options.workspace.id,
      workspacePath: options.workspace.path,
      mounts: (await listWorkspaceMounts({ ...options, workspaceId: options.workspace.id })) ?? [],
      space: null,
      previousRun: { directory: options.cwd },
    })
    return location.status === 'refused'
      ? {
          resolution: 'outside_mount',
          workingDirectory: options.cwd,
          reason: 'directory_outside_worker_mount',
        }
      : resolvedContext({
          nodeId: options.node.id,
          workspaceId: options.workspace.id,
          mountId: location.mount?.mountId ?? null,
          endpointId: location.mount?.endpointId ?? 'local',
          workingDirectory: location.workingDirectory,
          reason: 'unrecorded_node_in_location',
        })
  }

  if (!options.space) {
    return resolvedContext({
      nodeId: options.node.id,
      workspaceId: options.workspace.id,
      mountId: null,
      endpointId: 'local',
      workingDirectory: options.cwd,
      reason: 'legacy_node_without_space',
    })
  }

  const mounts = await listWorkspaceMounts({
    controlSurface: options.controlSurface,
    ctx: options.ctx,
    workspaceId: options.workspace.id,
  })
  const resolved = resolveSpaceMountContext({
    space: {
      directoryPath: options.cwd,
      targetMountId: options.space.targetMountId,
      boundary: options.space.boundary,
    },
    workspacePath: options.workspace.path,
    mounts: mounts ?? [],
  })

  // A Worker's folder outside its mount cannot be recovered here; it never becomes a local launch,
  // and it is not a lost Worker: reconnecting cannot help, so no binding is derived for the node.
  if (resolved.mount && !resolved.withinMount) {
    return {
      resolution: 'outside_mount',
      workingDirectory: resolved.workingDirectory,
      reason: 'space_outside_worker_mount',
    }
  }

  return resolvedContext({
    nodeId: options.node.id,
    workspaceId: options.workspace.id,
    mountId: resolved.mount?.mountId ?? null,
    endpointId: resolved.mount?.endpointId ?? 'local',
    workingDirectory: resolved.workingDirectory,
    reason: resolved.mount ? 'legacy_space_mount' : 'legacy_space_without_mount',
  })
}

export class RemoteWorkerBindingUnresolvedError extends Error {
  constructor(readonly launchContext: PrepareOrReviveLaunchContext) {
    super(`Remote worker binding could not be resolved (${launchContext.reason}).`)
    this.name = 'RemoteWorkerBindingUnresolvedError'
  }
}

export function spawnPreparedFallbackTerminal(
  options: Parameters<typeof spawnFallbackTerminal>[0] & {
    launchContext: Exclude<PrepareOrReviveLaunchContext, { resolution: 'outside_mount' }>
  },
) {
  const { launchContext } = options
  return withManagedClaudeFallback(
    {
      cwd: launchContext.workingDirectory,
      mountId: launchContext.mountId,
      endpointId: launchContext.endpointId,
    },
    (assertActive, assertExecution) => {
      const assertCallerActive = composeTerminalSpawnGuard(options.ctx)
      const guard = () => {
        assertCallerActive()
        assertActive?.()
      }
      return spawnFallbackTerminal({
        ...options,
        launchContext,
        ctx: assertActive
          ? {
              ...options.ctx,
              assertActive: guard,
              terminalSpawnLifecycle: {
                assertActive: guard,
                onSpawned: noteManagedClaudeRuntimeCreated,
                assertExecution: execution => {
                  options.ctx.terminalSpawnLifecycle?.assertExecution?.(execution)
                  assertExecution?.(execution)
                },
              },
            }
          : options.ctx,
      })
    },
  )
}

export async function spawnFallbackTerminal(options: {
  controlSurface: ControlSurface
  ctx: ControlSurfaceContext
  workspace: NormalizedPersistedWorkspace
  node: NormalizedPersistedNode
  space: NormalizedPersistedSpace | null
  cwd: string
  profileId: string | null
  geometry: PtyGeometry
  launchContext?: PrepareOrReviveLaunchContext
}): Promise<SpawnTerminalResult & { cwd: string; workerBinding: NodeWorkerBinding }> {
  const { geometry } = options
  const launchContext =
    options.launchContext ??
    (await resolvePrepareOrReviveLaunchContext({
      controlSurface: options.controlSurface,
      ctx: options.ctx,
      workspace: options.workspace,
      node: options.node,
      space: options.space,
      cwd: options.cwd,
    }))

  if (launchContext.resolution === 'outside_mount') {
    throw createTerminalSpawnApplicationError(launchContext.reason)
  }
  if (launchContext.resolution === 'unresolved_remote') {
    throw new RemoteWorkerBindingUnresolvedError(launchContext)
  }

  options.ctx.assertActive?.()
  if (launchContext.mountId) {
    const spawned = await invokeCommand<SpawnTerminalResult>(
      options.controlSurface,
      {
        ...options.ctx,
        spawnIdentity: {
          projectId: options.workspace.id,
          spaceId: options.space?.id ?? '',
          nodeId: options.node.id,
        },
      },
      {
        id: 'pty.spawnInMount',
        payload: {
          mountId: launchContext.mountId,
          cwdUri: toFileUri(launchContext.workingDirectory),
          profileId: options.profileId,
          cols: geometry.cols,
          rows: geometry.rows,
        },
      },
    )
    return {
      ...spawned,
      cwd: launchContext.workingDirectory,
      workerBinding: launchContext.workerBinding,
    }
  }

  const spawned = await invokeCommand<SpawnTerminalResult>(
    options.controlSurface,
    {
      ...options.ctx,
      spawnIdentity: {
        projectId: options.workspace.id,
        spaceId: options.space?.id ?? '',
        nodeId: options.node.id,
      },
    },
    {
      id: 'pty.spawn',
      payload: {
        cwd: launchContext.workingDirectory,
        workspaceId: options.workspace.id,
        profileId: options.profileId,
        cols: geometry.cols,
        rows: geometry.rows,
      },
    },
  )
  return {
    ...spawned,
    cwd: launchContext.workingDirectory,
    workerBinding: launchContext.workerBinding,
  }
}
