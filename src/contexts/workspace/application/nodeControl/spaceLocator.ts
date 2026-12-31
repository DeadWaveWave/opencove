import type {
  GitWorktreeInfo,
  MountDto,
  SpaceLocator,
  SpaceResolutionCandidate,
  WorkerEndpointDto,
} from '../../../../shared/contracts/dto'
import { createAppError, OpenCoveAppError } from '../../../../shared/errors/appError'
import {
  grantTargetRefusal,
  otherProjectRefusalKind,
} from '../../../../shared/errors/grantTargetRefusal'
import {
  isPathWithinRoot,
  isSameScopePath,
  rebaseAliasOntoRoot,
  scopePathKey,
} from '../../../../shared/utils/mountPathScope'
import type {
  NodeControlAppState,
  NodeControlSpace,
  NodeControlWorkspace,
} from './nodeControlState'
import { resolveSpaceMountContext } from '../../../space/application/resolveSpaceMountContext'
import { assertMutationProject, type NodeMutationAuthority } from './nodeMutationCommit'

type Workspace = NodeControlWorkspace
type Space = NodeControlSpace

export interface ResolvedSpaceForNodeControl {
  workspace: Workspace
  space: Space
  workingDirectory: string
  endpoint: WorkerEndpointDto
  mount: MountDto | null
  /** False when the Space is bound to a Worker mount that does not hold its folder (#892). */
  withinMount: boolean
}

/**
 * Whom a resolution serves. The resolver checks every Space it resolves against this caller, so
 * there is no unchecked resolution to call: a new locator consumer cannot forget the project rule.
 */
export interface SpaceLocatorCaller {
  /** The operation the resolution serves; a refusal names it. */
  readonly operationId: string
  /**
   * A session grant's write authority: its own project is searched first, and a result in another
   * project is refused below the Operator level. Null when no project binds the result (a person,
   * or a read).
   */
  readonly authority: NodeMutationAuthority | null
}

export interface SpaceLocatorResolverDeps {
  caller: SpaceLocatorCaller
  listEndpoints: () => Promise<WorkerEndpointDto[]>
  listMounts: (projectId: string) => Promise<MountDto[]>
  listWorktreesForMount: (mountId: string) => Promise<GitWorktreeInfo[]>
  listWorktreesForWorkspace: (workspace: Workspace) => Promise<GitWorktreeInfo[]>
}

function normalizeOptionalString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function isAbsolutePathLike(pathValue: string): boolean {
  return /^([a-zA-Z]:[\\/]|\\\\|\/)/.test(pathValue)
}

function branchEquals(left: string | null | undefined, right: string): boolean {
  return (left ?? '').trim() === right.trim()
}

function candidateFromResolved(
  resolved: ResolvedSpaceForNodeControl,
  matchReason: string,
  branch?: string | null,
): SpaceResolutionCandidate {
  return {
    spaceId: resolved.space.id,
    spaceName: resolved.space.name,
    projectId: resolved.workspace.id,
    worker: {
      endpointId: resolved.endpoint.endpointId,
      displayName: resolved.endpoint.displayName,
    },
    directoryPath: resolved.workingDirectory,
    matchReason,
    ...(branch !== undefined ? { branch } : {}),
  }
}

function throwAmbiguous(candidates: SpaceResolutionCandidate[]): never {
  throw createAppError('space.ambiguous', {
    details: { candidates },
    debugMessage: `Space locator matched ${candidates.length} spaces.`,
  })
}

function throwNotFound(): never {
  throw createAppError('space.not_found', {
    debugMessage: 'Space locator did not match any space.',
  })
}

function workspacesForProject(state: NodeControlAppState, projectId?: string | null): Workspace[] {
  const normalizedProjectId = normalizeOptionalString(projectId)
  return normalizedProjectId
    ? state.workspaces.filter(workspace => workspace.id === normalizedProjectId)
    : state.workspaces
}

async function createMountCache(
  workspaces: Workspace[],
  deps: SpaceLocatorResolverDeps,
): Promise<Map<string, MountDto[]>> {
  const uniqueWorkspaces = [
    ...new Map(workspaces.map(workspace => [workspace.id, workspace])).values(),
  ]
  const entries = await Promise.all(
    uniqueWorkspaces.map(
      async workspace => [workspace.id, await deps.listMounts(workspace.id)] as const,
    ),
  )
  return new Map(entries)
}

function resolveWorkerEndpoint(worker: string, endpoints: WorkerEndpointDto[]): WorkerEndpointDto {
  const normalized = worker.trim()
  const byId = endpoints.find(endpoint => endpoint.endpointId === normalized) ?? null
  if (byId) {
    return byId
  }

  const byDisplayName = endpoints.filter(endpoint => endpoint.displayName === normalized)
  if (byDisplayName.length === 1) {
    return byDisplayName[0]
  }

  if (byDisplayName.length > 1) {
    throw createAppError('common.invalid_input', {
      debugMessage: `Worker display name is ambiguous: ${normalized}`,
    })
  }

  throw createAppError('worker.unavailable', {
    details: { reason: 'worker_not_found', worker: normalized },
    debugMessage: `Unknown worker: ${normalized}`,
  })
}

function resolveMountForSpace(
  workspace: Workspace,
  space: Space,
  mountsByProject: Map<string, MountDto[]>,
  localEndpoint: WorkerEndpointDto,
): { mount: MountDto | null; endpointId: string; workingDirectory: string; withinMount: boolean } {
  const resolved = resolveSpaceMountContext({
    space,
    workspacePath: workspace.path,
    mounts: mountsByProject.get(workspace.id) ?? [],
  })

  return {
    mount: resolved.mount,
    endpointId: resolved.mount?.endpointId ?? localEndpoint.endpointId,
    workingDirectory: resolved.workingDirectory,
    withinMount: resolved.withinMount,
  }
}

async function enumerateResolvedSpaces(
  state: NodeControlAppState,
  deps: SpaceLocatorResolverDeps,
  projectId?: string | null,
): Promise<ResolvedSpaceForNodeControl[]> {
  const endpoints = await deps.listEndpoints()
  const localEndpoint = endpoints.find(endpoint => endpoint.endpointId === 'local') ?? {
    endpointId: 'local',
    kind: 'local' as const,
    displayName: 'Local',
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    access: null,
    remote: null,
  }
  const endpointById = new Map(endpoints.map(endpoint => [endpoint.endpointId, endpoint]))
  const workspaces = workspacesForProject(state, projectId)
  const mountsByProject = await createMountCache(workspaces, deps)
  const result: ResolvedSpaceForNodeControl[] = []

  for (const workspace of workspaces) {
    for (const space of workspace.spaces) {
      const resolved = resolveMountForSpace(workspace, space, mountsByProject, localEndpoint)
      const endpoint = endpointById.get(resolved.endpointId) ?? localEndpoint
      result.push({
        workspace,
        space,
        workingDirectory: resolved.workingDirectory,
        endpoint,
        mount: resolved.mount,
        withinMount: resolved.withinMount,
      })
    }
  }

  return result
}

async function resolveBySpaceId(
  state: NodeControlAppState,
  deps: SpaceLocatorResolverDeps,
  spaceId: string,
): Promise<ResolvedSpaceForNodeControl> {
  const all = await enumerateResolvedSpaces(state, deps)
  const matched = all.find(item => item.space.id === spaceId.trim()) ?? null
  if (!matched) {
    throwNotFound()
  }

  return matched
}

async function resolveBySpaceName(
  state: NodeControlAppState,
  deps: SpaceLocatorResolverDeps,
  locator: Extract<SpaceLocator, { kind: 'spaceName' }>,
): Promise<ResolvedSpaceForNodeControl> {
  const name = locator.name.trim()
  const matches = (await enumerateResolvedSpaces(state, deps, locator.projectId)).filter(
    item => item.space.name === name,
  )

  if (matches.length === 1) {
    return matches[0]
  }

  if (matches.length > 1) {
    throwAmbiguous(matches.map(item => candidateFromResolved(item, 'space-name')))
  }

  throwNotFound()
}

async function resolveByWorkerPath(
  state: NodeControlAppState,
  deps: SpaceLocatorResolverDeps,
  locator: Extract<SpaceLocator, { kind: 'workerPath' }>,
): Promise<ResolvedSpaceForNodeControl> {
  const inputPath = locator.path.trim()
  if (!isAbsolutePathLike(inputPath)) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'workerPath locator requires an absolute path.',
    })
  }

  const endpoint = resolveWorkerEndpoint(locator.worker, await deps.listEndpoints())
  const spaces = (await enumerateResolvedSpaces(state, deps, locator.projectId)).filter(
    item => item.endpoint.endpointId === endpoint.endpointId,
  )
  const written = spaces.filter(item => isPathWithinRoot(item.workingDirectory, inputPath))
  // A program prints the real path of a mount root that is a symlink (#995). It only says which
  // Space is meant when no Space holds the path as it is written.
  const matches =
    written.length > 0
      ? written
      : spaces.filter(item => {
          const spelled = item.mount ? rebaseAliasOntoRoot(item.mount, inputPath) : null
          return spelled !== null && isPathWithinRoot(item.workingDirectory, spelled)
        })

  if (matches.length === 0) {
    throwNotFound()
  }

  const scored = matches
    .map(item => ({ item, score: scopePathKey(item.workingDirectory).length }))
    .sort((a, b) => b.score - a.score)
  const bestScore = scored[0].score
  const best = scored.filter(item => item.score === bestScore).map(item => item.item)

  if (best.length === 1) {
    return best[0]
  }

  throwAmbiguous(best.map(item => candidateFromResolved(item, 'worker-path-longest-containing')))
}

async function resolveByWorkerBranch(
  state: NodeControlAppState,
  deps: SpaceLocatorResolverDeps,
  locator: Extract<SpaceLocator, { kind: 'workerBranch' }>,
): Promise<ResolvedSpaceForNodeControl> {
  const endpoint = resolveWorkerEndpoint(locator.worker, await deps.listEndpoints())
  const branch = locator.branch.trim()
  const spaces = (await enumerateResolvedSpaces(state, deps, locator.projectId)).filter(
    item => item.endpoint.endpointId === endpoint.endpointId,
  )
  const matches: Array<{ resolved: ResolvedSpaceForNodeControl; branch: string | null }> = []
  const uniqueMounts = [
    ...new Map(
      spaces.flatMap(resolved =>
        resolved.mount ? [[resolved.mount.mountId, resolved.mount] as const] : [],
      ),
    ).values(),
  ]
  const uniqueLocalWorkspaces = [
    ...new Map(
      spaces.flatMap(resolved =>
        resolved.mount ? [] : [[resolved.workspace.id, resolved.workspace] as const],
      ),
    ).values(),
  ]
  const worktreesByMount = new Map(
    await Promise.all(
      uniqueMounts.map(
        async mount => [mount.mountId, await deps.listWorktreesForMount(mount.mountId)] as const,
      ),
    ),
  )
  const worktreesByWorkspace = new Map(
    await Promise.all(
      uniqueLocalWorkspaces.map(
        async workspace => [workspace.id, await deps.listWorktreesForWorkspace(workspace)] as const,
      ),
    ),
  )

  for (const resolved of spaces) {
    const worktrees = resolved.mount
      ? (worktreesByMount.get(resolved.mount.mountId) ?? [])
      : (worktreesByWorkspace.get(resolved.workspace.id) ?? [])

    const matchedWorktree =
      worktrees.find(worktree => isSameScopePath(worktree.path, resolved.workingDirectory)) ?? null
    if (!matchedWorktree || !branchEquals(matchedWorktree.branch, branch)) {
      continue
    }

    matches.push({ resolved, branch: matchedWorktree.branch ?? null })
  }

  if (matches.length === 1) {
    return matches[0].resolved
  }

  if (matches.length > 1) {
    throwAmbiguous(
      matches.map(item => candidateFromResolved(item.resolved, 'worker-branch', item.branch)),
    )
  }

  throwNotFound()
}

function isAppErrorCode(error: unknown, code: string): boolean {
  return error instanceof OpenCoveAppError && error.code === code
}

async function resolveInScope(
  state: NodeControlAppState,
  deps: SpaceLocatorResolverDeps,
  locator: Exclude<SpaceLocator, { kind: 'spaceId' }>,
): Promise<ResolvedSpaceForNodeControl> {
  if (locator.kind === 'spaceName') {
    return await resolveBySpaceName(state, deps, locator)
  }
  if (locator.kind === 'workerPath') {
    return await resolveByWorkerPath(state, deps, locator)
  }
  return await resolveByWorkerBranch(state, deps, locator)
}

/**
 * A grant's locator without a project looks in the grant's own project first: one match there is
 * the answer, several are ambiguous among themselves. With none there, every project is searched
 * as for anyone; below the Operator level a match elsewhere is refused (several, too: none of them
 * is the caller's).
 */
async function resolveForCaller(
  state: NodeControlAppState,
  deps: SpaceLocatorResolverDeps,
  locator: SpaceLocator,
): Promise<ResolvedSpaceForNodeControl> {
  if (locator.kind === 'spaceId') {
    return await resolveBySpaceId(state, deps, locator.spaceId)
  }
  const { authority, operationId } = deps.caller
  if (!authority || normalizeOptionalString(locator.projectId)) {
    return await resolveInScope(state, deps, locator)
  }
  try {
    return await resolveInScope(state, deps, { ...locator, projectId: authority.projectId })
  } catch (error) {
    if (!isAppErrorCode(error, 'space.not_found')) {
      throw error
    }
  }
  try {
    return await resolveInScope(state, deps, locator)
  } catch (error) {
    if (!authority.anyProject && isAppErrorCode(error, 'space.ambiguous')) {
      throw grantTargetRefusal(otherProjectRefusalKind(authority.hostsAgent), operationId)
    }
    throw error
  }
}

/** Resolves a Space locator for its caller; a grant's result outside its project is refused. */
export async function resolveSpaceLocatorForNodeControl(
  state: NodeControlAppState,
  deps: SpaceLocatorResolverDeps,
  locator: SpaceLocator,
): Promise<ResolvedSpaceForNodeControl> {
  const resolved = await resolveForCaller(state, deps, locator)
  assertCallerProject(resolved.workspace.id, deps.caller)
  return resolved
}

/** The own-project rule for whatever a caller's request resolved to (a Space, or a project). */
export function assertCallerProject(projectId: string, caller: SpaceLocatorCaller): void {
  assertMutationProject(projectId, caller.authority ?? undefined, caller.operationId)
}

export async function listSpacesForNodeControl(
  state: NodeControlAppState,
  deps: SpaceLocatorResolverDeps,
  projectId?: string | null,
): Promise<ResolvedSpaceForNodeControl[]> {
  return await enumerateResolvedSpaces(state, deps, projectId)
}
