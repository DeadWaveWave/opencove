import type {
  AddProjectResult,
  CreateSpaceInput,
  CreateTopLevelSpaceResult,
  SpaceCreatePlacement,
} from '../../../shared/contracts/dto/workspaceBootstrap'
import type { WorkspaceBootstrapMutationOwner } from './workspaceBootstrapMutationOwner'
import { DEFAULT_AGENT_SETTINGS, normalizeAgentSettings } from '../../settings/domain/agentSettings'
import { resolveRootCanvasDirectory } from '../../space/application'
import { createAppError } from '../../../shared/errors/appError'
import {
  createProjectRecord,
  createTopLevelSpaceRecord,
  emptySpaceSize,
} from '../domain/workspaceBootstrap'
import { resolveWorkspaceNodesPlacement } from '../domain/workspaceNodePlacement'
import {
  persistNodeControlState,
  type NodeControlAppStateStore,
  type NodeControlWorkspace,
} from './nodeControl/nodeControlState'
import type { MountDto } from '../../../shared/contracts/dto'
import { planSpaceGroup } from './nodeControl/spaceCreateGroup'
import { placeSpaceNear, resolveSpaceNearAnchor } from './nodeControl/spaceCreateNear'
import { computeSpaceRectFromNodes } from '../domain/workspaceSpaceLayout'

export interface WorkspaceBootstrapPorts {
  mutationOwner: WorkspaceBootstrapMutationOwner
  validateSpaceDirectory: (mount: MountDto, directoryPath?: string) => Promise<string>
  store: NodeControlAppStateStore
  createId: () => string
  validateDirectory: (path: string) => Promise<string>
  approveRoot: (path: string) => Promise<unknown>
  listMounts: (projectId: string) => Promise<MountDto[]>
  createMount: (projectId: string, path: string) => Promise<MountDto>
  assertActive?: () => void
}

function newSpace(
  workspace: NodeControlWorkspace,
  mount: MountDto,
  input: { name: string; directoryPath?: string },
  settings: unknown,
  createId: () => string,
  /** Places a Space of the default size elsewhere (`near`) instead of the next free slot. */
  place?: (size: { width: number; height: number }) => {
    x: number
    y: number
    width: number
    height: number
  },
) {
  const size = emptySpaceSize(normalizeAgentSettings(settings).standardWindowSizeBucket)
  if (place) {
    return createTopLevelSpaceRecord({
      id: createId(),
      name: input.name,
      directoryPath: input.directoryPath ?? mount.rootPath,
      targetMountId: mount.mountId,
      rect: place(size),
    })
  }
  const result = resolveWorkspaceNodesPlacement({
    anchor: { x: Math.round(-size.width / 2), y: Math.round(-size.height / 2) },
    size,
    nodes: workspace.nodes.map(node => ({
      ...node,
      data: { width: node.width, height: node.height },
    })),
    spaceRects: workspace.spaces.flatMap(space => (space.rect ? [space.rect] : [])),
  })
  if (!result.canPlace) {
    throw createAppError('common.invalid_input', { debugMessage: 'No free space placement.' })
  }
  return createTopLevelSpaceRecord({
    id: createId(),
    name: input.name,
    directoryPath: input.directoryPath ?? mount.rootPath,
    targetMountId: mount.mountId,
    rect: { ...result.placement, ...size },
  })
}

async function addProjectMutation(
  ports: WorkspaceBootstrapPorts,
  input: { path: string; name?: string },
): Promise<AddProjectResult> {
  const path = await ports.validateDirectory(input.path)
  const revision = await ports.store.readAppStateRevision()
  const state = (await ports.store.readAppState()) ?? {
    formatVersion: 1,
    activeWorkspaceId: null,
    workspaces: [],
    settings: DEFAULT_AGENT_SETTINGS,
  }
  const existing = state.workspaces.find(workspace => workspace.path === path)
  const workspace =
    existing ??
    createProjectRecord({
      id: ports.createId(),
      name: input.name ?? path.split(/[\\/]/).filter(Boolean).at(-1) ?? path,
      path,
    })
  const mounts = existing ? await ports.listMounts(existing.id) : []
  let mount = mounts[0]

  ports.assertActive?.()
  await ports.approveRoot(path)
  ports.assertActive?.()
  if (!mount) {
    // A published mount may already be adopted by a renderer or another writer.
    // Never delete it as compensation for a later app-state conflict.
    mount = await ports.createMount(workspace.id, path)
  }
  const space =
    workspace.spaces.find(candidate => candidate.targetMountId === mount.mountId) ??
    newSpace(
      workspace,
      mount,
      { name: 'Space 1', directoryPath: await ports.validateSpaceDirectory(mount) },
      state.settings,
      ports.createId,
    )
  const nextWorkspace = {
    ...workspace,
    spaces: workspace.spaces.some(item => item.id === space.id)
      ? workspace.spaces
      : [...workspace.spaces, space],
  }
  ports.assertActive?.()
  await persistNodeControlState(
    ports.store,
    {
      ...state,
      activeWorkspaceId: workspace.id,
      workspaces: existing
        ? state.workspaces.map(item => (item.id === workspace.id ? nextWorkspace : item))
        : [...state.workspaces, nextWorkspace],
    },
    revision,
  )
  return {
    projectId: workspace.id,
    spaceId: space.id,
    mountId: mount.mountId,
    project: { id: workspace.id, name: workspace.name, path: workspace.path },
    space,
  }
}

async function createSpaceMutation(
  ports: WorkspaceBootstrapPorts,
  input: CreateSpaceInput,
): Promise<CreateTopLevelSpaceResult> {
  const revision = await ports.store.readAppStateRevision()
  const state = await ports.store.readAppState()
  const workspace = state?.workspaces.find(item => item.id === input.projectId)
  if (!state || !workspace) {
    throw createAppError('common.invalid_input', { debugMessage: 'Unknown projectId.' })
  }
  const mounts = await ports.listMounts(workspace.id)
  const mount = mounts[0]
  if (!mount) {
    throw createAppError('common.invalid_input', { debugMessage: 'Project has no default mount.' })
  }
  const nodeIds = input.nodeIds ?? []
  // Refused before any other check or write: an anchor on another level or in another project.
  const anchor = input.near
    ? resolveSpaceNearAnchor(state, workspace, input.near, nodeIds)
    : undefined
  const directoryPath = await ports.validateSpaceDirectory(mount, input.directoryPath)
  let placement: SpaceCreatePlacement | undefined
  const placeNear = anchor
    ? (defaultSize: { width: number; height: number }) => {
        const frames = workspace.nodes
          .filter(node => nodeIds.includes(node.id))
          .map(node => ({ ...node.position, width: node.width, height: node.height }))
        // Sized as the app sizes a Space wrapped around the nodes; empty: the default size.
        const size = frames.length ? computeSpaceRectFromNodes(frames) : defaultSize
        const near = placeSpaceNear({
          workspace,
          anchor,
          size: { width: size.width, height: size.height },
          nodeIds,
        })
        placement = { near: anchor.near, side: near.side }
        return near.rect
      }
    : undefined
  const placed = newSpace(
    workspace,
    mount,
    { ...input, directoryPath },
    state.settings,
    ports.createId,
    placeNear,
  )
  const plan = planSpaceGroup({
    state,
    workspace,
    space: placed,
    nodeIds,
    rootDirectory: resolveRootCanvasDirectory({
      projectId: workspace.id,
      workspacePath: workspace.path,
      mounts,
    }),
    allowOverlap: input.allowOverlap,
    placedNear: !!anchor,
  })
  const dryRun = input.dryRun === true
  let nextRevision = revision
  if (!dryRun) {
    ports.assertActive?.()
    nextRevision = await persistNodeControlState(ports.store, plan.state, revision)
  }
  return {
    projectId: workspace.id,
    spaceId: plan.space.id,
    mountId: mount.mountId,
    space: plan.space,
    dryRun,
    revision: nextRevision,
    wrappedNodeIds: plan.wrappedNodeIds,
    movedNodeIds: plan.movedNodeIds,
    pushed: plan.pushed,
    ...(placement ? { placement } : {}),
    warnings: plan.warnings,
  }
}

export function addProject(ports: WorkspaceBootstrapPorts, input: { path: string; name?: string }) {
  return ports.mutationOwner.run(() => addProjectMutation(ports, input))
}

export function createSpace(
  ports: WorkspaceBootstrapPorts,
  input: CreateSpaceInput,
): Promise<CreateTopLevelSpaceResult> {
  return ports.mutationOwner.run(() => createSpaceMutation(ports, input))
}
