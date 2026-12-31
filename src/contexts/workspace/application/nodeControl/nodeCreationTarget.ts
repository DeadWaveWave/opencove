import {
  hasNodeFrameCoordinates,
  NODE_NEAR_FRAME_ERROR,
} from '../../../../shared/utils/nodeNearFrame'
import type { CreateNodeInput } from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import { createTerminalSpawnApplicationError } from '../../../../shared/errors/terminalSpawnError'
import { resolveLaunchLocation } from '../../../space/application'
import { findNodeForNodeControl } from './nodeDtos'
import type { NodeControlNode } from './nodeControlState'
import type { NodeControlAppState } from './nodeControlState'
import {
  assertCallerProject,
  resolveSpaceLocatorForNodeControl,
  type ResolvedSpaceForNodeControl,
  type SpaceLocatorResolverDeps,
} from './spaceLocator'

export type ResolvedNodeCreationTarget = Omit<ResolvedSpaceForNodeControl, 'space'> & {
  space: ResolvedSpaceForNodeControl['space'] | null
  reference?: NodeControlNode
  referenceSpaceId?: string | null
}

/**
 * Where a node.create lands. Its project is checked against the caller whatever shape the request
 * has (a Space locator, a near reference or a bare project), before anything is created.
 */
export async function resolveNodeCreationTarget(
  state: NodeControlAppState,
  deps: SpaceLocatorResolverDeps,
  input: CreateNodeInput,
): Promise<ResolvedNodeCreationTarget> {
  const resolved = await resolveTarget(state, deps, input)
  assertCallerProject(resolved.workspace.id, deps.caller)
  return resolved
}

async function resolveTarget(
  state: NodeControlAppState,
  deps: SpaceLocatorResolverDeps,
  input: CreateNodeInput,
): Promise<ResolvedNodeCreationTarget> {
  if (input.near) {
    if (hasNodeFrameCoordinates(input.frame)) {
      throw createAppError('common.invalid_input', { debugMessage: NODE_NEAR_FRAME_ERROR })
    }
    if (input.near.target === 'root-canvas' && input.space) {
      throw createAppError('common.invalid_input', {
        debugMessage: 'near root intent conflicts with a Space locator.',
      })
    }
    const reference = findNodeForNodeControl(state.workspaces, input.near.nodeId)
    if (!reference) {
      throw createAppError('node.not_found')
    }
    if (input.projectId && reference.workspace.id !== input.projectId) {
      throw createAppError('common.invalid_input', {
        debugMessage: 'Reference belongs to another project.',
      })
    }
    const space =
      input.space ??
      (input.near.target === 'reference-container' && reference.spaceId
        ? { kind: 'spaceId' as const, spaceId: reference.spaceId }
        : null)
    const resolved = await resolveTarget(state, deps, {
      ...input,
      near: undefined,
      projectId: reference.workspace.id,
      space:
        space && space.kind !== 'spaceId'
          ? { ...space, projectId: space.projectId ?? reference.workspace.id }
          : space,
    })
    if (input.space && resolved.space?.id !== reference.spaceId) {
      throw createAppError('common.invalid_input', {
        debugMessage: 'Reference does not belong directly to the selected Space.',
      })
    }
    return { ...resolved, reference: reference.node, referenceSpaceId: reference.spaceId }
  }
  if (input.space) {
    const resolved = await resolveSpaceLocatorForNodeControl(state, deps, input.space)
    if (input.projectId && resolved.workspace.id !== input.projectId) {
      throw createAppError('common.invalid_input', {
        debugMessage: 'Space belongs to another project.',
      })
    }
    // A Space bound to a Worker whose mount does not hold its folder is refused here, before any
    // launch, with the one registry reason the other launch paths use (#892).
    if (resolved.mount && !resolved.withinMount) {
      throw createTerminalSpawnApplicationError('space_outside_worker_mount')
    }
    return resolved
  }
  const workspace = state.workspaces.find(item => item.id === input.projectId)
  if (!workspace) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'node.create requires an explicit project or Space.',
    })
  }
  const location = resolveLaunchLocation({
    projectId: workspace.id,
    workspacePath: workspace.path,
    mounts: await deps.listMounts(workspace.id),
    space: null,
    previousRun: null,
  })
  if (location.status === 'refused') {
    throw createAppError('common.invalid_input', { debugMessage: 'Project has no default mount.' })
  }
  const endpointId = location.mount?.endpointId ?? 'local'
  const endpoint = (await deps.listEndpoints()).find(item => item.endpointId === endpointId)
  if (!endpoint) {
    throw createAppError('worker.unavailable')
  }
  return {
    workspace,
    space: null,
    mount: location.mount,
    workingDirectory: location.workingDirectory,
    endpoint,
    withinMount: true,
  }
}
