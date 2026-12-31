import type {
  AgentSpawnAdmissionOwner,
  AgentSpawnPermit,
  GrantCreationAuthority,
} from '../nodeSpawn/AgentSpawnAdmissionOwner'
import { prepareNodeLineage, projectNodeLineages } from '../nodeLineage/NodeLineageOwner'
import { randomUUID } from 'node:crypto'
import { createAppError } from '../../../../shared/errors/appError'
import type {
  CreateNodeInput,
  CreateNodeResult,
  GetNodeInput,
  GetNodeResult,
  ListNodesInput,
  ListNodesResult,
} from '../../../../shared/contracts/dto'
import {
  requireNodeControlState,
  type NodeControlAppStateStore,
  type NodeControlNode,
  type NodeControlWorkspace,
} from './nodeControlState'
import { resolveNodeCreationTarget, type ResolvedNodeCreationTarget } from './nodeCreationTarget'
import type { TerminalPtyGeometry } from '../../../../shared/contracts/dto'
import { resolveNodeInitialTerminalPtyGeometry } from '../../domain/terminalPtyGeometry'
import { normalizeAgentSettings } from '../../../settings/domain/agentSettings'
import { resolvePlacement, workspaceWithNode } from './nodeCreatePlacement'
import {
  commitCreatedNode,
  cleanupFailedNodeCreation,
  guardCreatedNodeLayout,
  hasExplicitPosition,
} from './nodeCreateCommit'
import { assertTaskCanTakeAgent } from './nodeTaskLink'
import { assertReplaceable, type TerminalReplacements } from './terminalReplacements'
import { uncreatedRuntimeError } from './nodeCreateRuntimeFailure'
import {
  listSpacesForNodeControl,
  resolveSpaceLocatorForNodeControl,
  type SpaceLocatorResolverDeps,
} from './spaceLocator'
import {
  findNodeForNodeControl,
  isReadableNodeKind,
  unlistedNodes,
  toCanvasNodeDetail,
  toCanvasNodeSummary,
} from './nodeDtos'
import {
  assertNoFolderTitle,
  resolveFilesystemCreateData,
  type StatFilesystemEntry,
} from './nodeCreateFilesystem'
import type { NodeWorkerBinding } from '../../../../shared/types/nodeWorkerBinding'
import {
  isFilesystemCreateData,
  makeNode,
  normalizeCreateNodeData,
  pinsGivenTitle,
  resolveCreateFrame,
  resolveNodeTitle,
  type AgentNodeRuntimeData,
  type NodeControlCreateData,
  type TerminalNodeRuntimeData,
} from './nodeDataFactory'

export interface NodeControlRuntimeDeps {
  cleanupUncommittedSpawn?: (nodeId: string) => Promise<void>
  withSpawnPermit?: <T>(permit: AgentSpawnPermit, execute: () => Promise<T>) => Promise<T>
  assertActive?: () => void
  validateTarget?: (target: ResolvedNodeCreationTarget) => Promise<void>
  /** Documents and folders: `filesystem.stat` (or `statInMount`) with the caller's authority. */
  statFilesystemEntry?: StatFilesystemEntry
  launchAgent: (
    resolved: ResolvedNodeCreationTarget & { canvasNodeId?: string },
    data: Extract<NodeControlCreateData, { kind: 'agent' }>,
    geometry: TerminalPtyGeometry,
  ) => Promise<AgentNodeRuntimeData>
  spawnTerminal: (
    resolved: ResolvedNodeCreationTarget & { canvasNodeId?: string },
    data: Extract<NodeControlCreateData, { kind: 'terminal' }>,
    geometry: TerminalPtyGeometry,
  ) => Promise<TerminalNodeRuntimeData>
  killSession: (sessionId: string) => Promise<void> | void
  /**
   * Stop a managed Claude runtime once its node is gone: the managed owner kills it when no node
   * references it any more (the same cleanup its commit observer starts; calls join).
   */
  cleanupManagedSession?: (sessionId: string) => Promise<unknown>
  closePluginNode?: (nodeId: string) => Promise<void> | void
  closeWebsiteNode?: (nodeId: string) => Promise<void> | void
}

export async function listNodesForNodeControl(options: {
  store: NodeControlAppStateStore
  locatorDeps: SpaceLocatorResolverDeps
  input: ListNodesInput
}): Promise<ListNodesResult> {
  // Read the revision first: the listed state is at least as new as the reported revision.
  const revision = await options.store.readAppStateRevision()
  const state = requireNodeControlState(await options.store.readAppState())
  const kind = options.input.kind ?? null
  const unlisted = (nodes: NodeControlNode[], spaceIdOf: (nodeId: string) => string | null) =>
    kind || options.input.spawnedByNodeId ? {} : unlistedNodes(nodes, spaceIdOf)

  if (options.input.space) {
    const resolved = await resolveSpaceLocatorForNodeControl(
      state,
      options.locatorDeps,
      options.input.space,
    )
    const nodeById = new Map(resolved.workspace.nodes.map(node => [node.id, node]))
    const members = resolved.space.nodeIds
      .map(nodeId => nodeById.get(nodeId))
      .filter((node): node is NodeControlNode => !!node)
    return {
      projectId: resolved.workspace.id,
      spaceId: resolved.space.id,
      revision,
      ...unlisted(members, () => resolved.space.id),
      nodes: await projectNodeLineages(
        options.store,
        members
          .filter(node => isReadableNodeKind(node.kind))
          .filter(node => !kind || node.kind === kind)
          .map(node =>
            toCanvasNodeSummary({
              node,
              workspace: resolved.workspace,
              spaceId: resolved.space.id,
              observeTerminalRun: options.store.observeTerminalRun,
            }),
          ),
        options.input.spawnedByNodeId,
      ),
    }
  }

  const projectId = options.input.projectId ?? state.activeWorkspaceId ?? null
  const spaces = await listSpacesForNodeControl(state, options.locatorDeps, projectId)
  const spaceByNodeId = new Map<string, string>()
  for (const resolved of spaces) {
    for (const nodeId of resolved.space.nodeIds) {
      spaceByNodeId.set(nodeId, resolved.space.id)
    }
  }

  const workspaces = projectId
    ? state.workspaces.filter(workspace => workspace.id === projectId)
    : state.workspaces
  return {
    projectId,
    spaceId: null,
    revision,
    ...unlisted(
      workspaces.flatMap(workspace => workspace.nodes),
      nodeId => spaceByNodeId.get(nodeId) ?? null,
    ),
    nodes: await projectNodeLineages(
      options.store,
      workspaces.flatMap(workspace =>
        workspace.nodes
          .filter(node => isReadableNodeKind(node.kind))
          .filter(node => !kind || node.kind === kind)
          .map(node =>
            toCanvasNodeSummary({
              node,
              workspace,
              spaceId: spaceByNodeId.get(node.id) ?? null,
              observeTerminalRun: options.store.observeTerminalRun,
            }),
          ),
      ),
      options.input.spawnedByNodeId,
    ),
  }
}

export async function getNodeForNodeControl(options: {
  store: NodeControlAppStateStore
  input: GetNodeInput
}): Promise<GetNodeResult> {
  const state = requireNodeControlState(await options.store.readAppState())
  const matched = findNodeForNodeControl(state.workspaces, options.input.nodeId)
  if (!matched) {
    throw createAppError('node.not_found')
  }

  const detail = toCanvasNodeDetail({
    ...matched,
    observeTerminalRun: options.store.observeTerminalRun,
  })
  return { node: (await projectNodeLineages(options.store, [detail]))[0] }
}

export async function createNodeForNodeControl(options: {
  store: NodeControlAppStateStore
  locatorDeps: SpaceLocatorResolverDeps
  runtime: NodeControlRuntimeDeps
  input: CreateNodeInput
  now: Date
  /** Internal identity from an authenticated session grant, never a wire field. */
  callerNodeId?: string | null
  authority?: GrantCreationAuthority
  admission?: AgentSpawnAdmissionOwner
  /** Who replaced which terminal: makes one restart of a terminal start its command once. */
  replacements?: TerminalReplacements
}): Promise<CreateNodeResult> {
  assertNoFolderTitle(options.input.kind, options.input.title)
  // Read before the state: a placement planned on this revision is reused by the commit.
  const plannedRevision = await options.store.readAppStateRevision()
  const state = requireNodeControlState(await options.store.readAppState())
  const resolved = await resolveNodeCreationTarget(state, options.locatorDeps, options.input)
  let createData = normalizeCreateNodeData(options.input.kind, options.input.data)
  let filesystemBinding: NodeWorkerBinding | null = null
  if (isFilesystemCreateData(createData)) {
    const checked = await resolveFilesystemCreateData({
      target: resolved,
      data: createData,
      stat: options.runtime.statFilesystemEntry,
    })
    createData = checked.data
    filesystemBinding = checked.workerBinding
  }
  const replaces = options.input.replaces
  if (replaces !== undefined) {
    // Before anything is launched: the creation that replaces a terminal is the only one.
    const earlier = assertReplaceable(
      resolved.workspace,
      replaces,
      options.replacements,
      options.input.attemptId,
    )
    if (earlier !== null) {
      // The same attempt asked again: it started its terminal already; nothing starts now.
      return await repeatedReplacement(options.store, resolved.workspace, earlier, plannedRevision)
    }
  }
  const taskNodeId = createData.kind === 'agent' ? createData.taskNodeId : undefined
  if (taskNodeId !== undefined) {
    assertTaskCanTakeAgent({
      workspace: resolved.workspace,
      spaceId: resolved.space?.id ?? null,
      taskNodeId,
    })
  }
  const settings = normalizeAgentSettings(state.settings)
  const placement = resolvePlacement({
    workspace: resolved.workspace,
    space: resolved.space,
    kind: options.input.kind,
    bucket: settings.standardWindowSizeBucket,
    frame: options.input.frame,
    callerNodeId: options.callerNodeId,
    reference: resolved.reference,
  })
  const frame = resolveCreateFrame({
    kind: options.input.kind,
    size: placement.size,
    placement: placement.placement,
    frame: options.input.frame,
  })

  // Refuse an overlapping explicit frame before any process is launched; the commit rechecks.
  guardCreatedNodeLayout(
    resolved.workspace,
    workspaceWithNode(
      resolved.workspace,
      {
        ...makeNode({
          kind: options.input.kind,
          title: '',
          frame,
          data: createData,
          now: options.now.toISOString(),
          agentRuntime: null,
          terminalRuntime: null,
        }),
        id: '',
      },
      resolved.space?.id ?? null,
      !hasExplicitPosition(options.input),
    ),
    options.input,
    { id: '', kind: options.input.kind },
  )

  // One size for both runtime kinds: the estimate for the created frame and the font size (#905).
  const spawnGeometry = resolveNodeInitialTerminalPtyGeometry({
    width: frame.width,
    height: frame.height,
    terminalFontSize: settings.terminalFontSize,
  })

  await options.runtime.validateTarget?.(resolved)
  options.runtime.assertActive?.()
  const canvasNodeId = randomUUID()
  if (options.authority && (createData.kind === 'agent' || createData.kind === 'terminal')) {
    if (!options.store.nodeLineage || !options.store.commitCreatedNodeState) {
      throw createAppError('persistence.unavailable')
    }
    if (!options.admission || !options.runtime.withSpawnPermit) {
      throw createAppError('common.unavailable')
    }
    return options.admission.runCreation(
      options.store,
      {
        authority: options.authority,
        nodeId: canvasNodeId,
        title: options.input.title ?? undefined,
        kind: createData.kind,
        target: resolved,
        assertActive: () => options.runtime.assertActive?.(),
      },
      (permit, lineage) => options.runtime.withSpawnPermit!(permit, () => create(lineage)),
    )
  }
  if (createData.kind !== 'agent' && createData.kind !== 'terminal') {
    options.admission?.noteNonRuntimeCreation(canvasNodeId)
  }
  return create(await prepareNodeLineage(options.store, canvasNodeId, options.callerNodeId))

  async function create(
    lineage: import('../../domain/nodeLineage').NodeLineageRecord | null,
  ): Promise<CreateNodeResult> {
    options.runtime.assertActive?.()
    const spawnTarget = { ...resolved, canvasNodeId }
    let agentRuntime: AgentNodeRuntimeData | null = null
    let terminalRuntime: TerminalNodeRuntimeData | null = null
    let node: NodeControlNode
    try {
      if (createData.kind === 'agent') {
        agentRuntime = await options.runtime.launchAgent(spawnTarget, createData, spawnGeometry)
      } else if (createData.kind === 'terminal') {
        terminalRuntime = await options.runtime.spawnTerminal(
          spawnTarget,
          createData,
          spawnGeometry,
        )
      }
      node = makeNode({
        id: canvasNodeId,
        // A caller-named agent, terminal or note keeps its name, as a GUI rename pins it.
        titlePinnedByUser: pinsGivenTitle(options.input.kind, options.input.title),
        kind: options.input.kind,
        title: resolveNodeTitle({
          kind: options.input.kind,
          title: options.input.title,
          data: createData,
          agentRuntime,
          taskTitle:
            taskNodeId === undefined
              ? null
              : (resolved.workspace.nodes.find(candidate => candidate.id === taskNodeId)?.title ??
                null),
        }),
        frame,
        data: createData,
        now: options.now.toISOString(),
        agentRuntime,
        terminalRuntime,
        workerBinding: filesystemBinding,
      })
    } catch (error) {
      await options.runtime.cleanupUncommittedSpawn?.(canvasNodeId)
      if (replaces !== undefined) {
        options.replacements?.recordFailure(
          resolved.workspace.id,
          replaces,
          options.input.attemptId,
          error,
        )
      }
      throw uncreatedRuntimeError(error)
    }
    try {
      const committed = await commitCreatedNode({
        ...options,
        node,
        lineage,
        taskNodeId,
        initialTarget: resolved,
        planned: { revision: plannedRevision, placement },
      })
      if (replaces !== undefined) {
        options.replacements?.record(
          resolved.workspace.id,
          replaces,
          canvasNodeId,
          options.input.attemptId,
        )
      }
      return committed
    } catch (error) {
      return cleanupFailedNodeCreation(options.store, options.runtime, node, error)
    }
  }
}

/**
 * The answer to a replacement asked again with the same attempt: the terminal that attempt
 * started, as node.create reports a node, marked `repeated`. Nothing was placed or pushed now.
 */
async function repeatedReplacement(
  store: NodeControlAppStateStore,
  workspace: NodeControlWorkspace,
  nodeId: string,
  revision: number,
): Promise<CreateNodeResult> {
  const node = workspace.nodes.find(candidate => candidate.id === nodeId)
  if (!node) {
    // liveReplacement only answers with a node that exists in this workspace.
    throw createAppError('persistence.invalid_state', {
      debugMessage: 'The recorded replacement is not in the project. Nothing was started.',
    })
  }
  const spaceId = workspace.spaces.find(space => space.nodeIds.includes(nodeId))?.id ?? null
  const detail = toCanvasNodeDetail({
    node,
    workspace,
    spaceId,
    observeTerminalRun: store.observeTerminalRun,
  })
  return {
    revision,
    projectId: workspace.id,
    spaceId,
    node: (await projectNodeLineages(store, [detail]))[0],
    pushed: [],
    repeated: true,
  }
}
