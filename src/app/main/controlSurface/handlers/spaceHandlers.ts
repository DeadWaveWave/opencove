import { toCompactNodeData } from '../../../../contexts/workspace/application/nodeControl/nodeDtos'
import { updateSpace } from '../../../../contexts/workspace/application/nodeControl/spaceUpdate'
import { randomUUID } from 'node:crypto'
import {
  resolveUnrecordedWindowDirectory,
  type UnrecordedWindowDirectory,
} from '../../../../contexts/space/application'
import { planChildSpaceCreate } from '../../../../contexts/workspace/application/nodeControl/childSpaceCreate'
import type { PersistenceStore } from '../../../../platform/persistence/sqlite/PersistenceStore'
import type {
  NormalizedPersistedNode,
  NormalizedPersistedSpace,
} from '../../../../platform/persistence/sqlite/normalize'
import {
  normalizePersistedAppState,
  type NormalizedPersistedAppState,
} from '../../../../platform/persistence/sqlite/normalize'
import { commitNodeMutation } from '../../../../contexts/workspace/application'
import {
  spaceCreateChildOperation,
  spaceGetOperation,
  spaceListOperation,
  spaceUpdateOperation,
} from '../../../../shared/contracts/controlSurface/operations/domains/space'
import type {
  CanvasNodeKind,
  CanvasNodeSummary,
  CreateChildSpaceInput,
  CreateChildSpaceResult,
  GetSpaceResult,
  ListSpacesResult,
} from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import { isWorkspaceNodeKind } from '../../../../shared/sync/persistedStateValidationPrimitives'
import { assertNever } from '../../../../shared/utils/assertNever'
import type { ControlSurface } from '../controlSurface'
import { registerOperation } from '../registerOperation'

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object'
}

export function normalizeCanvasNodeKind(kind: unknown): CanvasNodeKind {
  if (!isWorkspaceNodeKind(kind)) {
    return 'unknown'
  }
  switch (kind) {
    case 'terminal':
    case 'agent':
    case 'task':
    case 'note':
    case 'image':
    case 'document':
    case 'folder':
    case 'website':
      return kind
    case 'role':
    case 'plugin':
      return 'unknown'
    default:
      return assertNever(kind)
  }
}

function toNodeSummary(node: {
  id: string
  kind: unknown
  title: unknown
  status?: unknown
  task?: unknown
}): CanvasNodeSummary {
  return {
    data: toCompactNodeData(node),
    id: node.id,
    kind: normalizeCanvasNodeKind(node.kind),
    title: typeof node.title === 'string' ? node.title : '',
    ...(typeof node.status === 'string' || node.status === null ? { status: node.status } : {}),
  }
}

type NodeSummaryInput = Parameters<typeof toNodeSummary>[0]

function toSpaceDto(space: NormalizedPersistedSpace, nodeById: Map<string, NodeSummaryInput>) {
  return {
    id: space.id,
    name: space.name,
    directoryPath: space.directoryPath,
    targetMountId: space.targetMountId,
    parentSpaceId: space.parentSpaceId,
    boundary: space.boundary,
    rect: space.rect,
    sortOrder: space.sortOrder,
    nodeIds: space.nodeIds,
    nodes: space.nodeIds.map(nodeId => {
      const node = nodeById.get(nodeId)
      return node ? toNodeSummary(node) : { id: nodeId, kind: 'unknown' as const, title: '' }
    }),
  }
}

function applyChildDirectoryExpectationToMovedNodes({
  nodes,
  movedNodeIds,
  nextDirectoryPath,
  unrecordedDirectory,
}: {
  nodes: NormalizedPersistedNode[]
  movedNodeIds: string[]
  nextDirectoryPath: string
  unrecordedDirectory: UnrecordedWindowDirectory | null
}): NormalizedPersistedNode[] {
  if (movedNodeIds.length === 0) {
    return nodes
  }

  const movedNodeIdSet = new Set(movedNodeIds)
  return nodes.map(node => {
    if (!movedNodeIdSet.has(node.id)) {
      return node
    }

    if (node.kind === 'agent' && isRecord(node.agent)) {
      return {
        ...node,
        expectedDirectory: nextDirectoryPath,
        agent: {
          ...node.agent,
          expectedDirectory: nextDirectoryPath,
        },
      }
    }

    if (node.kind === 'terminal') {
      const executionDirectory =
        typeof node.executionDirectory === 'string' && node.executionDirectory.trim().length > 0
          ? node.executionDirectory
          : (unrecordedDirectory ?? node.executionDirectory)

      return {
        ...node,
        executionDirectory,
        expectedDirectory: nextDirectoryPath,
      }
    }

    return node
  })
}

export function registerSpaceHandlers(
  controlSurface: ControlSurface,
  getPersistenceStore: () => Promise<PersistenceStore>,
): void {
  registerOperation(controlSurface, spaceUpdateOperation, {
    handle: async (ctx, input) => {
      const store = await getPersistenceStore()
      return updateSpace({
        store: {
          readAppState: async () => normalizePersistedAppState(await store.readAppState()),
          readAppStateRevision: () => store.readAppStateRevision(),
          writeAppState: (state, options) => store.writeAppState(state, options),
        },
        input,
        assertActive: ctx.assertActive,
      })
    },
    defaultErrorCode: 'common.unexpected',
  })

  registerOperation(controlSurface, spaceListOperation, {
    handle: async (_ctx, payload): Promise<ListSpacesResult> => {
      const store = await getPersistenceStore()
      const normalized = normalizePersistedAppState(await store.readAppState())

      const activeProjectId = normalized?.activeWorkspaceId ?? null
      const requestedProjectId = payload.projectId ?? null
      const effectiveProjectId = requestedProjectId ?? activeProjectId

      const workspace =
        effectiveProjectId && normalized
          ? (normalized.workspaces.find(item => item.id === effectiveProjectId) ?? null)
          : null

      const nodeById = new Map((workspace?.nodes ?? []).map(node => [node.id, node]))

      return {
        projectId: workspace?.id ?? effectiveProjectId,
        activeSpaceId: workspace?.activeSpaceId ?? null,
        spaces: (workspace?.spaces ?? []).map(space => toSpaceDto(space, nodeById)),
      }
    },
    defaultErrorCode: 'common.unexpected',
  })

  registerOperation(controlSurface, spaceGetOperation, {
    handle: async (_ctx, payload): Promise<GetSpaceResult> => {
      const store = await getPersistenceStore()
      const normalized = normalizePersistedAppState(await store.readAppState())
      const workspaces = normalized?.workspaces ?? []

      for (const workspace of workspaces) {
        const space = workspace.spaces.find(candidate => candidate.id === payload.spaceId) ?? null
        if (!space) {
          continue
        }

        const nodeById = new Map(workspace.nodes.map(node => [node.id, node]))
        return {
          projectId: workspace.id,
          activeSpaceId: workspace.activeSpaceId,
          space: {
            ...toSpaceDto(space, nodeById),
            // nodeIds lists direct members only; the child Spaces are the rest of the content.
            childSpaces: workspace.spaces
              .filter(candidate => candidate.parentSpaceId === space.id)
              .map(child => ({ id: child.id, name: child.name })),
          },
        }
      }

      throw createAppError('space.not_found', {
        debugMessage: `space.get: unknown space id: ${payload.spaceId}`,
      })
    },
    defaultErrorCode: 'common.unexpected',
  })

  registerOperation(controlSurface, spaceCreateChildOperation, {
    handle: async (ctx, payload): Promise<CreateChildSpaceResult> => {
      const store = await getPersistenceStore()
      // One id for every replay: a retried plan creates the same child Space.
      const childId = randomUUID()
      const plan = (normalized: NormalizedPersistedAppState) =>
        planChildSpaceCreateState(normalized, payload, childId)
      // A dry run reports the same child Space and writes nothing.
      if (payload.dryRun === true) {
        const normalized = normalizePersistedAppState(await store.readAppState())
        if (!normalized) {
          throw createAppError('common.invalid_input', {
            debugMessage: 'space.createChild requires an app state.',
          })
        }
        return { ...plan(normalized).value, dryRun: true }
      }
      // Planned inside the shared commit, as arrange is: a concurrent canvas write replays the
      // plan on the new snapshot instead of failing the create. The plan reads the normalized
      // snapshot the commit just read (the same object), so it keeps the persisted record types.
      let lastRead: NormalizedPersistedAppState | null = null
      const committed = await commitNodeMutation({
        store: {
          readAppState: async () => {
            lastRead = normalizePersistedAppState(await store.readAppState())
            return lastRead
          },
          readAppStateRevision: () => store.readAppStateRevision(),
          writeAppState: (state, options) => store.writeAppState(state, options),
        },
        assertActive: ctx.assertActive,
        plan: state => {
          if (!lastRead || lastRead !== state) {
            throw createAppError('common.unexpected', {
              debugMessage: 'space.createChild planned on a snapshot it did not read.',
            })
          }
          const planned = plan(lastRead)
          return { state: planned.nextState, value: planned.value }
        },
      })
      const { revision: _revision, ...value } = committed
      return value
    },
    defaultErrorCode: 'common.unexpected',
  })
}

/**
 * `space create --in` on one normalized snapshot: the shared plan (`planChildSpaceCreate`), the
 * moved nodes' directories, and the result. Pure, so the commit can replay it.
 */
function planChildSpaceCreateState(
  normalized: NormalizedPersistedAppState,
  payload: CreateChildSpaceInput,
  childId: string,
): { nextState: NormalizedPersistedAppState; value: CreateChildSpaceResult } {
  const requestedProjectId = payload.projectId ?? null
  const workspace =
    normalized.workspaces.find(item =>
      requestedProjectId
        ? item.id === requestedProjectId
        : item.spaces.some(space => space.id === payload.parentSpaceId),
    ) ?? null
  if (!workspace) {
    throw createAppError('space.not_found', {
      debugMessage: `space.createChild: unknown parent space id: ${payload.parentSpaceId}`,
    })
  }
  // The app's Create Child Space recipe, plus what Create Space does on the root canvas: what is
  // in the way is pushed aside and the parent grows, and a plan that would still draw the child
  // over a non-member is refused before anything is written.
  const planned = planChildSpaceCreate({
    workspace,
    input: payload,
    createId: () => childId,
    defaultName: count => `Space ${count}`,
  })
  if (!planned.ok) {
    const code = planned.code === 'parent_not_found' ? 'space.not_found' : 'common.invalid_input'
    throw createAppError(code, {
      debugMessage: `space.createChild failed: ${planned.code}`,
    })
  }
  const result = planned.created
  const nextNodes = applyChildDirectoryExpectationToMovedNodes({
    nodes: planned.workspace.nodes,
    movedNodeIds: result.movedNodeIds,
    nextDirectoryPath: result.childSpace.directoryPath,
    // Only for a terminal that recorded no directory, which then keeps none when this is unknown.
    unrecordedDirectory: resolveUnrecordedWindowDirectory(
      { projectId: workspace.id, workspacePath: workspace.path },
      null,
    ),
  })
  const nodeById = new Map(nextNodes.map(node => [node.id, node]))
  return {
    nextState: {
      ...normalized,
      workspaces: normalized.workspaces.map(candidate =>
        candidate.id === workspace.id
          ? { ...candidate, nodes: nextNodes, spaces: planned.workspace.spaces }
          : candidate,
      ),
    },
    value: {
      projectId: workspace.id,
      activeSpaceId: workspace.activeSpaceId,
      childSpace: {
        ...toSpaceDto(result.childSpace, nodeById),
        rect: result.childSpace.rect,
      },
      movedNodeIds: result.movedNodeIds,
      pushed: planned.pushed,
      ancestorsGrown: planned.ancestorsGrown,
    },
  }
}
