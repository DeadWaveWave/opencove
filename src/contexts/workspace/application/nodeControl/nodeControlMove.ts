import type {
  MovedNodeDto,
  MoveNodesInput,
  MoveNodesResult,
} from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import {
  collectAncestorSpaces,
  isRectInsideRect,
  rectsOverlap,
  resolveSpaceWorkingDirectory,
  type RectLike,
} from '../../../space/application'
import { normalizeAgentSettings } from '../../../settings/domain'
import { commitNodeMutation } from './nodeMutationCommit'
import {
  replaceNodeControlWorkspace,
  requireNodeControlState,
  type NodeControlAppState,
  type NodeControlAppStateStore,
  type NodeControlNode,
  type NodeControlWorkspace,
} from './nodeControlState'
import { growNodeCreationSpaces } from './nodeCreateSpaceGrowth'
import { resolvePlacement } from './nodeCreatePlacement'
import { guardNodeLayout } from './nodeLayoutGuard'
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

function moveCommand(nodeIds: string[], suffix: string) {
  return `opencove node move ${nodeIds.map(id => `--node ${id}`).join(' ')} ${suffix}`
}

/** An explicit rectangle must be visibly inside its destination and inside no other Space. */
function assertExplicitRectangles(
  workspace: NodeControlWorkspace,
  destinationId: string | null,
  rects: RectLike[],
  nodeIds: string[],
) {
  const derived = nodeNearSpaceRects(workspace)
  const allowed = new Set(
    destinationId
      ? [
          destinationId,
          ...collectAncestorSpaces(workspace.spaces, destinationId).map(space => space.id),
        ]
      : [],
  )
  const destinationRect = destinationId ? derived.get(destinationId) : null
  if (destinationRect && rects.some(rect => !isRectInsideRect(rect, destinationRect))) {
    throw createAppError('common.invalid_input', {
      debugMessage: `The requested position lies outside Space ${JSON.stringify(destinationId)} (x ${destinationRect.x}, y ${destinationRect.y}, width ${destinationRect.width}, height ${destinationRect.height}). Coordinates must place the nodes inside their destination. Nothing was changed.`,
      details: {
        reason: 'outside_destination',
        destinationRect,
        next: [moveCommand(nodeIds, `--to ${destinationId}`)],
      },
    })
  }
  for (const space of workspace.spaces) {
    const rect = derived.get(space.id)
    if (allowed.has(space.id) || !rect || !rects.some(item => rectsOverlap(item, rect))) {
      continue
    }
    throw createAppError('common.invalid_input', {
      debugMessage: `The requested position lies inside Space ${JSON.stringify(space.name)} (${space.id}), not ${destinationId ? `only in Space ${JSON.stringify(destinationId)}` : 'on the open root canvas'}. Coordinates never change membership. Nothing was changed.`,
      details: {
        reason: 'inside_other_space',
        spaceId: space.id,
        next: [
          moveCommand(nodeIds, `--to ${space.id}`),
          moveCommand(nodeIds, destinationId ? `--to ${destinationId}` : '--root-canvas'),
        ],
      },
    })
  }
}

type DirectoryExpectation = (
  node: NodeControlNode,
  directory: string,
  workspacePath: string,
) => Partial<NodeControlNode>

/** Runtime windows record the directory their new Space expects, as a canvas drop does. */
const DIRECTORY_EXPECTATION: Partial<Record<string, DirectoryExpectation>> = {
  agent: (node, directory) =>
    node.agent && typeof node.agent === 'object'
      ? { agent: { ...(node.agent as Record<string, unknown>), expectedDirectory: directory } }
      : {},
  terminal: (node, directory, workspacePath) => ({
    executionDirectory: node.executionDirectory?.trim() ? node.executionDirectory : workspacePath,
    expectedDirectory: directory,
  }),
}

function placeNode(
  workspace: NodeControlWorkspace,
  node: NodeControlNode,
  position: { x: number; y: number },
  destinationId: string | null,
  seedRects: ReturnType<typeof nodeNearSpaceRects>,
): NodeControlWorkspace {
  const destination = destinationId
    ? workspace.spaces.find(space => space.id === destinationId)!
    : null
  const membershipChanges = !(
    destination?.nodeIds.includes(node.id) ??
    !workspace.spaces.some(space => space.nodeIds.includes(node.id))
  )
  const directory = resolveSpaceWorkingDirectory(destination, workspace.path)
  // Same directory expectation as a canvas drop; the running process is never touched.
  const moved: NodeControlNode = {
    ...node,
    position,
    ...(membershipChanges
      ? DIRECTORY_EXPECTATION[node.kind]?.(node, directory, workspace.path)
      : {}),
  }
  const withNode = {
    ...workspace,
    nodes: workspace.nodes.map(candidate => (candidate.id === node.id ? moved : candidate)),
  }
  const grown = destinationId
    ? growNodeCreationSpaces(withNode, destinationId, rectOf(moved), seedRects)
    : withNode.spaces
  return {
    ...withNode,
    spaces: grown.map(space => ({
      ...space,
      nodeIds:
        space.id === destinationId
          ? space.nodeIds.includes(node.id)
            ? space.nodeIds
            : [...space.nodeIds, node.id]
          : space.nodeIds.filter(id => id !== node.id),
    })),
  }
}

/** Pure plan for one snapshot; the CAS loop replays it on a definite revision conflict. */
export function planNodeMove(
  state: NodeControlAppState,
  input: MoveNodesInput,
): { state: NodeControlAppState; value: MoveValue } {
  const { workspace: before, targets, destination, reference } = resolveMoveTargets(state, input)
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
    if (placement.kind === 'at') {
      assertExplicitRectangles(
        before,
        destinationId,
        moving.map(target => ({ ...rectOf(target.node), ...positions.get(target.node.id)! })),
        movingIds,
      )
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
    workspace = placeNode(workspace, current, position, destinationId, seedRects)
    pending.delete(current.id)
  }
  const warnings = moving.length
    ? guardNodeLayout({
        before,
        after: workspace,
        explicit: placement?.kind === 'at',
        allowOverlap: input.allowOverlap,
        next: spaceIds => {
          const where = destinationId ? `--to ${destinationId}` : '--root-canvas'
          return [
            ...spaceIds
              .filter(id => id !== destinationId)
              .slice(0, 1)
              .map(id => moveCommand(movingIds, `--to ${id}`)),
            moveCommand(movingIds, where),
            ...(placement?.kind === 'at'
              ? [
                  moveCommand(
                    movingIds,
                    `${where} --x ${placement.x} --y ${placement.y} --allow-overlap`,
                  ),
                ]
              : []),
          ]
        },
      })
    : []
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
      warnings,
    },
  }
}

/** One CAS write for the whole request; a request that changes nothing writes nothing. */
export async function moveNodesForNodeControl(options: {
  store: NodeControlAppStateStore
  input: MoveNodesInput
  assertActive?: () => void
}): Promise<MoveNodesResult> {
  const revision = await options.store.readAppStateRevision()
  const preview = planNodeMove(
    requireNodeControlState(await options.store.readAppState()),
    options.input,
  )
  if (options.input.dryRun || !preview.value.changed) {
    return toMoveResult(preview.value, revision, options.input.dryRun === true)
  }
  const committed = await commitNodeMutation({
    store: options.store,
    assertActive: options.assertActive,
    plan: state => planNodeMove(state, options.input),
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
    warnings: value.warnings,
  }
}
