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
import { agentRunStateToRuntimeStatus } from '../../domain/workspaceNodePresentation'
import type { WorkspaceNodeKind } from '../../domain/workspaceNodeSizing'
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
import {
  drawsOverNeighbours,
  makeRoomForArrangedChildSpace,
  toDrawnWorkspace,
} from './nodeControlArrangeRoom'
import { commitNodeMutation, nodePayload } from './nodeMutationCommit'
import { assertInCanvasDomain } from './nodeLayoutGuard'
import {
  replaceNodeControlWorkspace,
  requireNodeControlState,
  type NodeControlAgentRunObserver,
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

const PROJECT_ARRANGE_AGENT_OBSERVATION: Record<
  WorkspaceNodeKind,
  (
    node: NodeControlNode,
    observeAgentRunState?: NodeControlAgentRunObserver,
  ) => Pick<WorkspaceArrangeNodeData, 'agentOverlay' | 'agentRuntimeObservation'>
> = {
  agent: (node, observeAgentRunState) => {
    const observed = node.sessionId ? (observeAgentRunState?.(node.sessionId) ?? null) : null
    const status = agentRunStateToRuntimeStatus(observed?.state)
    return status ? { agentRuntimeObservation: { status } } : {}
  },
  terminal: (node, observeAgentRunState) => {
    const observed = node.sessionId ? (observeAgentRunState?.(node.sessionId) ?? null) : null
    const status = agentRunStateToRuntimeStatus(observed?.state)
    return observed && status && status !== 'exited'
      ? {
          agentOverlay: { activity: { phase: observed.state }, status },
          agentRuntimeObservation: { status },
        }
      : {}
  },
  task: () => ({}),
  note: () => ({}),
  role: () => ({}),
  image: () => ({}),
  document: () => ({}),
  folder: () => ({}),
  website: () => ({}),
  plugin: () => ({}),
}

/**
 * The fields of a window the arrange algorithm reads, as the renderer derives them when it loads
 * the document (`toRuntimeNodes`): a payload shaped like a task's or an image's, plus the live
 * Agent run state observed by the Worker so GUI and CLI card ranking agree (#966).
 */
function toArrangeNodeData(
  node: NodeControlNode & { kind: WorkspaceArrangeNodeData['kind'] },
  observeAgentRunState?: NodeControlAgentRunObserver,
): WorkspaceArrangeNodeData {
  const payload = nodePayload(node.task)
  const task =
    'requirement' in payload
      ? {
          createdAt: typeof payload.createdAt === 'string' ? payload.createdAt : null,
          status: typeof payload.status === 'string' ? payload.status : null,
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
    status: node.status,
    exitCode: node.exitCode,
    task,
    image,
    ...PROJECT_ARRANGE_AGENT_OBSERVATION[node.kind](node, observeAgentRunState),
  }
}

function toArrangeNodes(
  workspace: NodeControlWorkspace,
  observeAgentRunState?: NodeControlAgentRunObserver,
): WorkspaceArrangeNode[] {
  return workspace.nodes.flatMap(node => {
    const { kind } = node
    return isWorkspaceNodeKind(kind)
      ? [
          {
            id: node.id,
            position: node.position,
            data: toArrangeNodeData({ ...node, kind }, observeAgentRunState),
          },
        ]
      : []
  })
}

/** The nodes as they are drawn: a collapsed window at its card size. */
function toDrawnArrangeNodes(workspace: NodeControlWorkspace): WorkspaceArrangeNode[] {
  return toArrangeNodes(toDrawnWorkspace(workspace))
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
    // Deterministic: the same canvas gives the same plan, so this is a layout refusal, not a retry.
    throw createAppError('layout.would_overlap', {
      debugMessage: 'Arrange produced a layout that breaks Space containment. Nothing was changed.',
      details: { reason: 'arrange_breaks_containment', violations },
    })
  }
}

/** Runs the GUI's Arrange for a project's root canvas or one Space, as the GUI's default does. */
function planCanvasArrange(
  state: NodeControlAppState,
  input: CanvasArrangeInput,
  observeAgentRunState?: NodeControlAgentRunObserver,
): ArrangePlan {
  const workspace = resolveTargetWorkspace(state, input)
  const settings = normalizeAgentSettings(state.settings)
  const viewport = input.viewport ?? { ...WORKSPACE_ARRANGE_DEFAULT_VIEWPORT }
  const style = { alignCanonicalSizes: !settings.preserveWindowSizesOnArrange }
  const nodes = toArrangeNodes(workspace, observeAgentRunState)
  // Collapsed windows arrange as cards, as in the app (workspaceArrange.cardBlocks).
  const cardNodeIds = new Set(workspace.collapsedNodeIds ?? [])
  const arrangeSpace = (spaceId: string, spaceFit: 'tight' | 'keep') =>
    arrangeWorkspaceInSpace({
      spaceId,
      nodes,
      spaces: workspace.spaces,
      cardNodeIds,
      viewport,
      standardWindowSizeBucket: settings.standardWindowSizeBucket,
      style: { ...style, spaceFit },
    })
  const layout =
    input.spaceId !== undefined
      ? arrangeSpace(input.spaceId, 'tight')
      : arrangeWorkspaceCanvas({
          nodes,
          spaces: workspace.spaces,
          cardNodeIds,
          wrapWidth: resolveArrangeWrapWidth(viewport),
          viewport,
          standardWindowSizeBucket: settings.standardWindowSizeBucket,
          style,
        })

  const warnings: string[] = layout.warnings.map(warning => warning.kind)
  let nextWorkspace = applyArrangeLayout(workspace, layout)
  if (input.spaceId !== undefined) {
    const roomy = makeRoomForArrangedChildSpace(workspace, nextWorkspace, input.spaceId)
    if (!roomy) {
      // No room to grow inside the parent: arrange within the Space's current size instead. A
      // kept size cannot grow over anything; if the packing still did, or found no packing at
      // all, the canvas stays as it was (the result then reads changed: false).
      const kept = applyArrangeLayout(workspace, arrangeSpace(input.spaceId, 'keep'))
      warnings.push('space_no_room')
      nextWorkspace = drawsOverNeighbours(workspace, kept) ? workspace : kept
    } else {
      nextWorkspace = roomy
    }
  }

  assertArrangeKeepsSpaceContainment(
    { nodes: toDrawnArrangeNodes(workspace), spaces: workspace.spaces },
    { nodes: toDrawnArrangeNodes(nextWorkspace), spaces: nextWorkspace.spaces },
  )
  // Like every other write: no frame the arrange changes may end outside the canvas domain.
  assertInCanvasDomain(workspace, nextWorkspace)
  // Growing over a neighbour is allowed, as in the app; the result says so, judged on what is
  // drawn (a collapsed window is its card).
  const grown = findArrangeOverlaps(toDrawnWorkspace(workspace), toDrawnWorkspace(nextWorkspace))

  return {
    workspace: nextWorkspace,
    projectId: workspace.id,
    spaceId: input.spaceId ?? null,
    movedNodes: changedNodeRows(workspace, nextWorkspace),
    spaces: changedSpaceRows(workspace, nextWorkspace),
    warnings: [...new Set([...warnings, ...grown.warnings])],
    overlaps: grown.overlaps,
  }
}

function applyArrangeLayout(
  workspace: NodeControlWorkspace,
  layout: {
    didChange: boolean
    nodes: WorkspaceArrangeNode[]
    spaces: NodeControlWorkspace['spaces']
  },
): NodeControlWorkspace {
  if (!layout.didChange) {
    return workspace
  }
  const arrangedById = new Map(layout.nodes.map(node => [node.id, node]))
  return {
    ...workspace,
    nodes: workspace.nodes.map(node => {
      const arranged = arrangedById.get(node.id)
      if (!arranged) {
        return node
      }
      const to = frameOf(arranged.position, arranged.data)
      return sameFrame(frameOf(node.position, node), to)
        ? node
        : { ...node, position: { x: to.x, y: to.y }, width: to.width, height: to.height }
    }),
    spaces: layout.spaces,
  }
}

function changedNodeRows(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
): ArrangePlan['movedNodes'] {
  const beforeById = new Map(before.nodes.map(node => [node.id, node]))
  return after.nodes.flatMap(node => {
    const previous = beforeById.get(node.id)
    const from = previous ? frameOf(previous.position, previous) : null
    const to = frameOf(node.position, node)
    return from && !sameFrame(from, to)
      ? [{ id: node.id, kind: node.kind, title: node.title, from, to }]
      : []
  })
}

/** Spaces whose rectangle changes, with the rectangle before (`from`) and after (`to`, `rect`). */
function changedSpaceRows(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
): ArrangePlan['spaces'] {
  const previousRectById = new Map(before.spaces.map(space => [space.id, space.rect]))
  return after.spaces.flatMap(space => {
    const from = previousRectById.get(space.id) ?? null
    return space.rect && (!from || !sameFrame(from, space.rect))
      ? [
          {
            spaceId: space.id,
            name: space.name,
            rect: { ...space.rect },
            from: from ? { ...from } : null,
            to: { ...space.rect },
          },
        ]
      : []
  })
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

/**
 * The state and the revision it has: a write between the two reads would otherwise give a dry run
 * a revision older than the snapshot it planned on. Re-reads until the revision is the same on
 * both sides of the state read.
 */
async function readConsistentSnapshot(
  store: NodeControlAppStateStore,
): Promise<{ revision: number; state: NodeControlAppState }> {
  let revision = await store.readAppStateRevision()
  for (let attempt = 1; ; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop -- each attempt depends on the previous read
    const state = requireNodeControlState(await store.readAppState())
    // eslint-disable-next-line no-await-in-loop -- each attempt depends on the previous read
    const after = await store.readAppStateRevision()
    // A canvas written to without pause: report the newest revision seen, never an older one.
    if (after === revision || attempt === 5) {
      return { revision: after, state }
    }
    revision = after
  }
}

export async function arrangeCanvasForNodeControl(options: {
  store: NodeControlAppStateStore
  input: CanvasArrangeInput
  assertActive?: () => void
}): Promise<CanvasArrangeResult> {
  const { store, input } = options
  const dryRun = input.dryRun === true
  const snapshot = await readConsistentSnapshot(store)
  const { revision } = snapshot
  const preview = planCanvasArrange(snapshot.state, input, store.observeAgentRunState)
  if (dryRun || !hasChanges(preview)) {
    return toResult(preview, { revision, dryRun })
  }
  // Re-plans from the snapshot of each attempt, so a concurrent write is never overwritten.
  const committed = await commitNodeMutation({
    store,
    assertActive: options.assertActive,
    plan: state => {
      const plan = planCanvasArrange(state, input, store.observeAgentRunState)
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
