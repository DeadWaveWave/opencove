import type {
  MountDto,
  MovedNodeDto,
  MoveNodesInput,
  MoveNodesResult,
} from '../../../../shared/contracts/dto'
import {
  loadRootCanvasDirectory,
  resolveSpaceDirectory,
  resolveUnrecordedWindowDirectory,
  type RectLike,
  type RootCanvasDirectory,
  type UnrecordedWindowDirectory,
} from '../../../space/application'
import { normalizeAgentSettings } from '../../../settings/domain'
import { commitNodeMutation } from './nodeMutationCommit'
import {
  replaceNodeControlWorkspace,
  requireNodeControlState,
  type NodeControlAppState,
  type NodeControlAppStateStore,
  type NodeControlNode,
  type NodeControlTerminalRunObserver,
  type NodeControlWorkspace,
} from './nodeControlState'
import { resolvePlacement } from './nodeCreatePlacement'
import { growPlacementSpaces, pushedBystanders } from './nodePlacementPushAway'
import { guardNodeLayout, nodeMoveCommands } from './nodeLayoutGuard'
import { nodeNearSpaceRects } from './nodeNearSpaceRects'
import {
  assertTaskCanChangeSpace,
  placementKind,
  resolveMoveTargets,
  type MoveTarget,
} from './nodeMoveTargets'

type MoveValue = Omit<MoveNodesResult, 'revision' | 'dryRun'>

const rectOf = (node: NodeControlNode): RectLike => ({
  ...node.position,
  width: node.width,
  height: node.height,
})

function boundingBox(rects: RectLike[]): RectLike {
  const left = Math.min(...rects.map(rect => rect.x))
  const top = Math.min(...rects.map(rect => rect.y))
  const right = Math.max(...rects.map(rect => rect.x + rect.width))
  const bottom = Math.max(...rects.map(rect => rect.y + rect.height))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

type DirectoryExpectation = (
  node: NodeControlNode,
  directory: string,
  unrecordedDirectory: UnrecordedWindowDirectory | null,
) => Partial<NodeControlNode>

/** Runtime windows record the directory their new Space expects, as a canvas drop does. */
const DIRECTORY_EXPECTATION: Partial<Record<string, DirectoryExpectation>> = {
  agent: (node, directory) =>
    node.agent && typeof node.agent === 'object'
      ? { agent: { ...(node.agent as Record<string, unknown>), expectedDirectory: directory } }
      : {},
  terminal: (node, directory, unrecordedDirectory) => ({
    executionDirectory: node.executionDirectory?.trim()
      ? node.executionDirectory
      : (unrecordedDirectory ?? node.executionDirectory),
    expectedDirectory: directory,
  }),
}

function placeNode(
  workspace: NodeControlWorkspace,
  node: NodeControlNode,
  position: { x: number; y: number },
  destinationId: string | null,
  seedRects: ReturnType<typeof nodeNearSpaceRects>,
  pushAway: boolean,
  rootDirectory: RootCanvasDirectory | null,
): NodeControlWorkspace {
  const destination = destinationId
    ? workspace.spaces.find(space => space.id === destinationId)!
    : null
  const membershipChanges = !(
    destination?.nodeIds.includes(node.id) ??
    !workspace.spaces.some(space => space.nodeIds.includes(node.id))
  )
  const directory = resolveSpaceDirectory(destination, rootDirectory)
  const unrecordedDirectory = resolveUnrecordedWindowDirectory(
    { projectId: workspace.id, workspacePath: workspace.path },
    rootDirectory,
  )
  // Same directory expectation as a canvas drop, which records none that is not known; the running
  // process is never touched.
  const moved: NodeControlNode = {
    ...node,
    position,
    ...(membershipChanges && directory !== null
      ? DIRECTORY_EXPECTATION[node.kind]?.(node, directory, unrecordedDirectory)
      : {}),
  }
  const placed: NodeControlWorkspace = {
    ...workspace,
    nodes: workspace.nodes.map(candidate => (candidate.id === node.id ? moved : candidate)),
    spaces: workspace.spaces.map(space => ({
      ...space,
      nodeIds:
        space.id === destinationId
          ? space.nodeIds.includes(node.id)
            ? space.nodeIds
            : [...space.nodeIds, node.id]
          : space.nodeIds.filter(id => id !== node.id),
    })),
  }
  return destinationId
    ? growPlacementSpaces({
        before: workspace,
        placed,
        spaceId: destinationId,
        rect: rectOf(moved),
        seedRects,
        pushAway,
      })
    : placed
}

/** Pure plan for one snapshot; the CAS loop replays it on a definite revision conflict. */
export function planNodeMove(
  state: NodeControlAppState,
  input: MoveNodesInput,
  rootDirectory: RootCanvasDirectory | null,
  observeTerminalRun?: NodeControlTerminalRunObserver,
): { state: NodeControlAppState; value: MoveValue } {
  const {
    workspace: before,
    targets,
    destination,
    reference,
  } = resolveMoveTargets(state, input, observeTerminalRun)
  const destinationId = destination?.id ?? null
  const placement = input.placement
  const moving = targets.filter(target => placement || target.fromSpaceId !== destinationId)
  for (const target of moving) {
    if (target.fromSpaceId !== destinationId) {
      assertTaskCanChangeSpace(before, target.node)
    }
  }
  const seedRects = nodeNearSpaceRects(before)
  // The source never shrinks: a Space without a stored rectangle keeps its pre-move bounds.
  const sources = new Set(
    moving
      .map(target => target.fromSpaceId)
      .filter((id): id is string => !!id && id !== destinationId),
  )
  let workspace: NodeControlWorkspace = {
    ...before,
    spaces: before.spaces.map(space =>
      sources.has(space.id) && !space.rect
        ? { ...space, rect: seedRects.get(space.id) ?? null }
        : space,
    ),
  }
  const movingIds = moving.map(target => target.node.id)
  const bucket = normalizeAgentSettings(state.settings).standardWindowSizeBucket
  const positions = new Map<string, { x: number; y: number }>()
  if (placement && moving.length) {
    const box = boundingBox(moving.map(target => rectOf(target.node)))
    const origin =
      placement.kind === 'at'
        ? { x: placement.x, y: placement.y }
        : resolvePlacement({
            workspace,
            space: destination ? workspace.spaces.find(space => space.id === destinationId)! : null,
            kind: placementKind(moving[0].node),
            bucket,
            size: { width: box.width, height: box.height },
            reference,
            excludeNodeIds: new Set(movingIds),
          }).placement
    for (const target of moving) {
      positions.set(target.node.id, {
        x: origin.x + target.node.position.x - box.x,
        y: origin.y + target.node.position.y - box.y,
      })
    }
  }
  const pending = new Set(movingIds)
  for (const target of moving) {
    const current = workspace.nodes.find(node => node.id === target.node.id)!
    const position =
      positions.get(current.id) ??
      resolvePlacement({
        workspace,
        space: destination ? workspace.spaces.find(space => space.id === destinationId)! : null,
        kind: placementKind(current),
        bucket,
        size: { width: current.width, height: current.height },
        // On the root canvas the search starts beside the node's current container.
        callerNodeId: destination ? undefined : current.id,
        excludeNodeIds: pending,
      }).placement
    workspace = placeNode(
      workspace,
      current,
      position,
      destinationId,
      seedRects,
      placement?.kind !== 'at',
      rootDirectory,
    )
    pending.delete(current.id)
  }
  const warnings = moving.length
    ? guardNodeLayout({
        before,
        after: workspace,
        explicit: placement?.kind === 'at',
        allowOverlap: input.allowOverlap,
        placed: { nodeIds: movingIds, destinationId, insideDestination: true },
        next: spaceIds => {
          const where = destinationId ? `--to ${destinationId}` : '--root-canvas'
          return [
            ...spaceIds
              .filter(id => id !== destinationId)
              .slice(0, 1)
              .flatMap(id => nodeMoveCommands(movingIds, `--to ${id}`)),
            ...nodeMoveCommands(movingIds, where),
            ...(placement?.kind === 'at'
              ? nodeMoveCommands(
                  movingIds,
                  `${where} --x ${placement.x} --y ${placement.y} --allow-overlap`,
                )
              : []),
          ]
        },
      })
    : []
  const pushed = pushedBystanders(before, workspace, destinationId, new Set(movingIds))
  const nodes = targets.map((target: MoveTarget): MovedNodeDto => {
    const node = workspace.nodes.find(candidate => candidate.id === target.node.id)!
    return {
      id: node.id,
      kind: target.node.kind as MovedNodeDto['kind'],
      title: node.title,
      fromSpaceId: target.fromSpaceId,
      spaceId: destinationId,
      frame: { ...node.position, width: node.width, height: node.height },
      changed:
        target.fromSpaceId !== destinationId ||
        node.position.x !== target.node.position.x ||
        node.position.y !== target.node.position.y,
    }
  })
  return {
    state: replaceNodeControlWorkspace(state, workspace),
    value: {
      changed: nodes.some(node => node.changed),
      projectId: before.id,
      spaceId: destinationId,
      nodes,
      spaces: grownSpaces(before, workspace, new Set(pushed.map(item => item.id))),
      pushed,
      warnings,
    },
  }
}

/** Side effect of a move: Spaces whose stored boundary grew to fit the moved windows (pushed ones are in `pushed`). */
function grownSpaces(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
  pushedIds: ReadonlySet<string>,
): MoveNodesResult['spaces'] {
  return after.spaces.flatMap(space => {
    if (pushedIds.has(space.id)) {
      return []
    }
    const from = before.spaces.find(candidate => candidate.id === space.id)?.rect ?? null
    const to = space.rect ?? null
    return JSON.stringify(from) === JSON.stringify(to)
      ? []
      : [{ id: space.id, name: space.name, from, to }]
  })
}

/** One CAS write for the whole request; a request that changes nothing writes nothing. */
export async function moveNodesForNodeControl(options: {
  store: NodeControlAppStateStore
  input: MoveNodesInput
  listMounts: (projectId: string) => Promise<readonly Pick<MountDto, 'rootPath'>[]>
  assertActive?: () => void
}): Promise<MoveNodesResult> {
  const { input, store } = options
  const revision = await store.readAppStateRevision()
  const state = requireNodeControlState(await store.readAppState())
  const { workspace } = resolveMoveTargets(state, input, store.observeTerminalRun)
  const rootDirectory = await loadRootCanvasDirectory({
    projectId: workspace.id,
    workspacePath: workspace.path,
    listMounts: options.listMounts,
  })
  const plan = (from: NodeControlAppState) =>
    planNodeMove(from, input, rootDirectory, store.observeTerminalRun)
  const preview = plan(state)
  if (input.dryRun || !preview.value.changed) {
    return toMoveResult(preview.value, revision, input.dryRun === true)
  }
  const committed = await commitNodeMutation({
    store,
    assertActive: options.assertActive,
    plan: from => {
      const next = plan(from)
      return { ...next, unchanged: !next.value.changed }
    },
  })
  return toMoveResult(committed, committed.revision, false)
}

function toMoveResult(value: MoveValue, revision: number, dryRun: boolean): MoveNodesResult {
  return {
    changed: value.changed,
    dryRun,
    revision,
    projectId: value.projectId,
    spaceId: value.spaceId,
    nodes: value.nodes,
    spaces: value.spaces,
    pushed: value.pushed,
    warnings: value.warnings,
  }
}
