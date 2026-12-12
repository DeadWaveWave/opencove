import type {
  CanvasArrangeFrame,
  CanvasArrangeInput,
  CanvasArrangeResult,
} from '../../../../shared/contracts/dto/canvasArrange'
import { createAppError } from '../../../../shared/errors/appError'
import { isWorkspaceNodeKind } from '../../../../shared/sync/persistedStateValidationPrimitives'
import { normalizeAgentSettings } from '../../../settings/domain'
import { arrangeWorkspaceCanvas } from '../../domain/workspaceArrange/workspaceArrange.canvas'
import { arrangeWorkspaceInSpace } from '../../domain/workspaceArrange/workspaceArrange.inSpace'
import {
  findArrangeContainmentViolations,
  type ArrangeContainmentViolation,
} from '../../domain/workspaceArrange/workspaceArrange.nesting'
import type {
  WorkspaceArrangeNode,
  WorkspaceArrangeNodeData,
  WorkspaceArrangeSpace,
} from '../../domain/workspaceArrange/workspaceArrange.shared'
import {
  resolveArrangeWrapWidth,
  WORKSPACE_ARRANGE_DEFAULT_VIEWPORT,
} from '../../domain/workspaceArrange/workspaceArrange.viewport'
import { findArrangeOverlaps } from './nodeControlArrangeOverlaps'
import { commitNodeMutation, nodePayload } from './nodeMutationCommit'
import {
  replaceNodeControlWorkspace,
  requireNodeControlState,
  type NodeControlAppState,
  type NodeControlAppStateStore,
  type NodeControlNode,
  type NodeControlWorkspace,
} from './nodeControlState'

type ArrangePlan = Omit<
  CanvasArrangeResult,
  'changed' | 'revision' | 'dryRun' | 'nodes' | 'moved' | 'overlaps'
> & {
  overlaps: NonNullable<CanvasArrangeResult['overlaps']>
  movedNodes: Array<Omit<CanvasArrangeResult['nodes'][number], 'changed'>>
  workspace: NodeControlWorkspace
}

/**
 * The fields of a durable record the arrange reads, as the renderer derives them when it loads the
 * document (`toRuntimeNodes`): a payload shaped like a task's or an image's. The algorithm reads
 * each only on a window of that kind. A durable record has no live Agent overlay, so it arranges
 * as its durable kind.
 */
function toArrangeNodeData(
  node: NodeControlNode & { kind: WorkspaceArrangeNodeData['kind'] },
): WorkspaceArrangeNodeData {
  const payload = nodePayload(node.task)
  const task =
    'requirement' in payload
      ? {
          createdAt: typeof payload.createdAt === 'string' ? payload.createdAt : null,
          linkedAgentNodeId:
            typeof payload.linkedAgentNodeId === 'string' ? payload.linkedAgentNodeId : null,
        }
      : null
  const image =
    'assetId' in payload && 'mimeType' in payload
      ? {
          naturalWidth: typeof payload.naturalWidth === 'number' ? payload.naturalWidth : null,
          naturalHeight: typeof payload.naturalHeight === 'number' ? payload.naturalHeight : null,
        }
      : null
  return {
    kind: node.kind,
    width: node.width,
    height: node.height,
    startedAt: node.startedAt,
    task,
    image,
  }
}

function toArrangeNodes(workspace: NodeControlWorkspace): WorkspaceArrangeNode[] {
  return workspace.nodes.flatMap(node => {
    const { kind } = node
    return isWorkspaceNodeKind(kind)
      ? [{ id: node.id, position: node.position, data: toArrangeNodeData({ ...node, kind }) }]
      : []
  })
}

function frameOf(
  position: { x: number; y: number },
  size: { width: number; height: number },
): CanvasArrangeFrame {
  return { x: position.x, y: position.y, width: size.width, height: size.height }
}

function sameFrame(left: CanvasArrangeFrame, right: CanvasArrangeFrame): boolean {
  return (
    left.x === right.x &&
    left.y === right.y &&
    left.width === right.width &&
    left.height === right.height
  )
}

function resolveTargetWorkspace(
  state: NodeControlAppState,
  input: CanvasArrangeInput,
): NodeControlWorkspace {
  if (input.spaceId !== undefined) {
    const workspace = state.workspaces.find(candidate =>
      candidate.spaces.some(space => space.id === input.spaceId),
    )
    if (!workspace || (input.projectId !== undefined && workspace.id !== input.projectId)) {
      throw createAppError('space.not_found')
    }
    return workspace
  }
  const workspace = state.workspaces.find(candidate => candidate.id === input.projectId)
  if (!workspace) {
    throw createAppError('common.invalid_input', { debugMessage: 'Unknown projectId.' })
  }
  return workspace
}

interface ArrangeLayoutSnapshot {
  nodes: WorkspaceArrangeNode[]
  spaces: WorkspaceArrangeSpace[]
}

function violationKey(violation: ArrangeContainmentViolation): string {
  return violation.kind === 'space_outside_parent'
    ? `${violation.kind}:${violation.spaceId}:${violation.containerId}`
    : `${violation.kind}:${violation.nodeId}:${violation.containerId}`
}

/**
 * I4: an arrange never leaves a child Space outside its parent or a member outside its Space.
 * Containment the canvas already lacked before the arrange is not the arrange's doing.
 */
export function assertArrangeKeepsSpaceContainment(
  before: ArrangeLayoutSnapshot,
  after: ArrangeLayoutSnapshot,
): void {
  const existing = new Set(
    findArrangeContainmentViolations({ ...before, padding: 0 }).map(violationKey),
  )
  const violations = findArrangeContainmentViolations({ ...after, padding: 0 }).filter(
    violation => !existing.has(violationKey(violation)),
  )
  if (violations.length > 0) {
    throw createAppError('common.unexpected', {
      debugMessage: 'Arrange produced a layout that breaks Space containment; nothing was changed.',
      details: { reason: 'arrange_breaks_containment', violations },
    })
  }
}

/** Runs the GUI's Arrange for a project's root canvas or one Space, as the GUI's default does. */
function planCanvasArrange(state: NodeControlAppState, input: CanvasArrangeInput): ArrangePlan {
  const workspace = resolveTargetWorkspace(state, input)
  const settings = normalizeAgentSettings(state.settings)
  const viewport = input.viewport ?? { ...WORKSPACE_ARRANGE_DEFAULT_VIEWPORT }
  const style = { alignCanonicalSizes: !settings.preserveWindowSizesOnArrange }
  const nodes = toArrangeNodes(workspace)
  const layout =
    input.spaceId !== undefined
      ? arrangeWorkspaceInSpace({
          spaceId: input.spaceId,
          nodes,
          spaces: workspace.spaces,
          viewport,
          standardWindowSizeBucket: settings.standardWindowSizeBucket,
          style,
        })
      : arrangeWorkspaceCanvas({
          nodes,
          spaces: workspace.spaces,
          wrapWidth: resolveArrangeWrapWidth(viewport),
          viewport,
          standardWindowSizeBucket: settings.standardWindowSizeBucket,
          style,
        })

  const arrangedById = new Map(layout.nodes.map(node => [node.id, node]))
  const movedNodes: ArrangePlan['movedNodes'] = []
  const nextNodes = workspace.nodes.map(node => {
    const arranged = arrangedById.get(node.id)
    if (!arranged || !layout.didChange) {
      return node
    }
    const from = frameOf(node.position, node)
    const to = frameOf(arranged.position, arranged.data)
    if (sameFrame(from, to)) {
      return node
    }
    movedNodes.push({ id: node.id, kind: node.kind, title: node.title, from, to })
    return { ...node, position: { x: to.x, y: to.y }, width: to.width, height: to.height }
  })

  const previousRectById = new Map(workspace.spaces.map(space => [space.id, space.rect]))
  const spaces: ArrangePlan['spaces'] = []
  for (const space of layout.didChange ? layout.spaces : []) {
    const previous = previousRectById.get(space.id) ?? null
    if (space.rect && (!previous || !sameFrame(previous, space.rect))) {
      spaces.push({ spaceId: space.id, rect: { ...space.rect } })
    }
  }

  const nextWorkspace = {
    ...workspace,
    nodes: nextNodes,
    spaces: layout.didChange ? layout.spaces : workspace.spaces,
  }
  assertArrangeKeepsSpaceContainment(
    { nodes, spaces: workspace.spaces },
    { nodes: toArrangeNodes(nextWorkspace), spaces: nextWorkspace.spaces },
  )
  // Growing over a neighbour is allowed, as in the app; the result says so.
  const grown = findArrangeOverlaps(workspace, nextWorkspace)

  return {
    workspace: nextWorkspace,
    projectId: workspace.id,
    spaceId: input.spaceId ?? null,
    movedNodes,
    spaces,
    warnings: [...new Set([...layout.warnings.map(warning => warning.kind), ...grown.warnings])],
    overlaps: grown.overlaps,
  }
}

function hasChanges(plan: ArrangePlan): boolean {
  return plan.movedNodes.length > 0 || plan.spaces.length > 0
}

function toResult(
  plan: ArrangePlan,
  outcome: { revision: number; dryRun: boolean },
): CanvasArrangeResult {
  // A dry run reports what the real run would change, so both report the same values.
  const changed = hasChanges(plan)
  return {
    changed,
    ...outcome,
    projectId: plan.projectId,
    spaceId: plan.spaceId,
    nodes: plan.movedNodes.map(move => ({ ...move, changed: true })),
    moved: { nodes: plan.movedNodes.length, spaces: plan.spaces.length },
    spaces: plan.spaces,
    warnings: plan.warnings,
    ...(plan.overlaps.length > 0 ? { overlaps: plan.overlaps } : {}),
  }
}

export async function arrangeCanvasForNodeControl(options: {
  store: NodeControlAppStateStore
  input: CanvasArrangeInput
  assertActive?: () => void
}): Promise<CanvasArrangeResult> {
  const { store, input } = options
  const dryRun = input.dryRun === true
  const revision = await store.readAppStateRevision()
  const preview = planCanvasArrange(requireNodeControlState(await store.readAppState()), input)
  if (dryRun || !hasChanges(preview)) {
    return toResult(preview, { revision, dryRun })
  }
  // Re-plans from the snapshot of each attempt, so a concurrent write is never overwritten.
  const committed = await commitNodeMutation({
    store,
    assertActive: options.assertActive,
    plan: state => {
      const plan = planCanvasArrange(state, input)
      return {
        state: replaceNodeControlWorkspace(state, plan.workspace),
        value: { plan },
        unchanged: !hasChanges(plan),
      }
    },
  })
  return toResult(committed.plan, {
    revision: committed.revision,
    dryRun,
  })
}
