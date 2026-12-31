import { isFilesystemNodeKind } from '../../domain/filesystemCanvasNode'
import type {
  ManagedCanvasNodeKind,
  UpdateNodeInput,
  UpdateNodeResult,
} from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import { resolveWebsiteNavigationUrl } from '../../../../shared/utils/websiteUrl'
import {
  isNodeControlRevisionConflict,
  replaceNodeControlWorkspace,
  requireNodeControlState,
  type NodeControlAppStateStore,
  type NodeControlNode,
  type NodeControlWorkspace,
} from './nodeControlState'
import { findNodeForNodeControl, toCanvasNodeDetail, toCanvasNodeSummary } from './nodeDtos'
import { assertNodeTargetMatches } from './nodeTargetExpectations'
import { previousNodeFields } from './nodeUpdatePrevious'
import { clampFrameSize, normalizeUpdateNodeData, pinsGivenTitle } from './nodeDataFactory'
import { growNodeCreationSpaces } from './nodeCreateSpaceGrowth'
import { nodeNearSpaceRects } from './nodeNearSpaceRects'
import type { NodeMutationAuthority } from './nodeMutationCommit'
import { settleTaskHolder } from './nodeTaskHolder'
import { guardNodeLayout } from './nodeLayoutGuard'
import { assertNoFolderTitle } from './nodeCreateFilesystem'
import { collectAncestorSpaces } from '../../../space/application'

export async function updateNodeForNodeControl(options: {
  store: NodeControlAppStateStore
  input: UpdateNodeInput
  /** The session grant that writes; absent for a person. */
  authority?: NodeMutationAuthority
  assertActive?: () => void
}): Promise<UpdateNodeResult> {
  /* eslint-disable no-await-in-loop -- Rebase the complete pure update on each bounded CAS attempt. */
  for (let attempt = 0; attempt < 3; attempt++) {
    const expectedRevision = await options.store.readAppStateRevision()
    const state = requireNodeControlState(await options.store.readAppState())
    const matched = findNodeForNodeControl(state.workspaces, options.input.nodeId)
    if (!matched) {
      throw createAppError('node.not_found')
    }
    // On each attempt's snapshot: still the kind, Space, state and title the caller selected it by.
    assertNodeTargetMatches(
      toCanvasNodeSummary({ ...matched, observeTerminalRun: options.store.observeTerminalRun }),
      options.input,
    )
    if (matched.node.kind !== options.input.kind) {
      throw createAppError('common.invalid_input', {
        debugMessage: 'node.update kind does not match target node.',
      })
    }
    assertNoFolderTitle(options.input.kind, options.input.title)

    const data = normalizeUpdateNodeData(options.input.kind, options.input.data) as Record<
      string,
      unknown
    >
    const updated = updateNode(matched.node, options.input, data)
    const settled = await settleTaskHolder({
      store: options.store,
      authority: options.authority,
      workspace: matched.workspace,
      before: matched.node,
      after: updated,
      status: data.status,
    })
    const written = settled ?? [updated]
    const nextNode = written[0]
    const frameChanged =
      nextNode.position.x !== matched.node.position.x ||
      nextNode.position.y !== matched.node.position.y ||
      nextNode.width !== matched.node.width ||
      nextNode.height !== matched.node.height
    const growthSpaceId = frameChanged ? matched.spaceId : null
    const nextWorkspace = {
      ...matched.workspace,
      nodes: matched.workspace.nodes.map(node => written.find(next => next.id === node.id) ?? node),
      ...(growthSpaceId
        ? {
            spaces: growNodeCreationSpaces(
              matched.workspace,
              growthSpaceId,
              { ...nextNode.position, width: nextNode.width, height: nextNode.height },
              // Derive before moving so missing bounds retain the entire previous envelope.
              nodeNearSpaceRects(matched.workspace),
            ),
          }
        : {}),
    }
    const warnings = frameChanged
      ? guardNodeLayout({
          before: matched.workspace,
          after: nextWorkspace,
          // An update has no automatic placement: every coordinate or size is the caller's.
          explicit: true,
          allowOverlap: options.input.allowOverlap,
          placed: { nodeIds: [nextNode.id], destinationId: matched.spaceId },
          next: spaceIds =>
            updateOverlapNext(
              matched.workspace,
              nextNode,
              options.input.frame,
              matched.spaceId,
              spaceIds,
            ),
        })
      : []
    const detail = () =>
      toCanvasNodeDetail({
        node: nextNode,
        workspace: nextWorkspace,
        spaceId: matched.spaceId,
        observeTerminalRun: options.store.observeTerminalRun,
      })
    // A write that changes nothing writes nothing.
    if (sameStoredNode(matched.node, nextNode)) {
      return {
        changed: false,
        ...(options.input.dryRun ? { dryRun: true as const } : {}),
        revision: expectedRevision,
        node: detail(),
      }
    }
    // What the write replaces, read from the state this attempt planned on (never a second read).
    const previous = previousNodeFields(
      toCanvasNodeDetail({
        node: matched.node,
        workspace: matched.workspace,
        spaceId: matched.spaceId,
        observeTerminalRun: options.store.observeTerminalRun,
      }),
      detail(),
      {
        before: matched.node.titlePinnedByUser === true,
        after: nextNode.titlePinnedByUser === true,
      },
    )
    if (options.input.dryRun) {
      // The guard above already refused a layout the write would refuse.
      return {
        changed: true,
        dryRun: true,
        revision: expectedRevision,
        node: detail(),
        previous,
        ...(warnings.length ? { warnings } : {}),
      }
    }
    options.assertActive?.()
    const result = await options.store.writeAppState(
      replaceNodeControlWorkspace(state, nextWorkspace),
      { expectedRevision },
    )
    if (result.ok) {
      return {
        changed: true,
        revision: result.revision ?? (await options.store.readAppStateRevision()),
        node: detail(),
        previous,
        ...(warnings.length ? { warnings } : {}),
      }
    }

    // Preserve single-attempt behavior for updates without growth, including root nodes. A status
    // is decided again: the write that came first may be the claim that now holds the task.
    const rebases = growthSpaceId !== null || settled !== null
    if (!rebases || !isNodeControlRevisionConflict(result.error) || attempt === 2) {
      throw createAppError(result.error)
    }
  }
  /* eslint-enable no-await-in-loop */
  throw new Error('Node update persistence attempts exhausted.')
}

/** Equal apart from the task's own `updatedAt` stamp, which every task update renews. */
function sameStoredNode(before: NodeControlNode, after: NodeControlNode): boolean {
  const comparable = (node: NodeControlNode) =>
    JSON.stringify({
      ...node,
      task:
        node.task && typeof node.task === 'object'
          ? { ...(node.task as Record<string, unknown>), updatedAt: null }
          : node.task,
    })
  return comparable(before) === comparable(after)
}

function updateNode(
  node: NodeControlNode,
  input: UpdateNodeInput,
  data: Record<string, unknown>,
): NodeControlNode {
  const nextFrame = input.frame
    ? {
        position: {
          x:
            typeof input.frame.x === 'number' && Number.isFinite(input.frame.x)
              ? input.frame.x
              : node.position.x,
          y:
            typeof input.frame.y === 'number' && Number.isFinite(input.frame.y)
              ? input.frame.y
              : node.position.y,
        },
        size: clampFrameSize({
          kind: node.kind as ManagedCanvasNodeKind,
          width:
            typeof input.frame.width === 'number' && Number.isFinite(input.frame.width)
              ? input.frame.width
              : node.width,
          height:
            typeof input.frame.height === 'number' && Number.isFinite(input.frame.height)
              ? input.frame.height
              : node.height,
        }),
      }
    : null

  const title = typeof input.title === 'string' ? input.title.trim() || node.title : node.title
  const labelColorOverride =
    input.labelColorOverride === undefined ? node.labelColorOverride : input.labelColorOverride
  const task = updateKindData(node, input.kind, data)
  return {
    ...node,
    title,
    // A renamed agent, terminal or note keeps its name (node convert keeps a note's name).
    ...(pinsGivenTitle(input.kind, input.title)
      ? { titlePinnedByUser: true, titleIsLiteral: true }
      : {}),
    position: nextFrame?.position ?? node.position,
    width: nextFrame?.size.width ?? node.width,
    height: nextFrame?.size.height ?? node.height,
    task,
    ...(labelColorOverride !== node.labelColorOverride ? { labelColorOverride } : {}),
  }
}

/** Coordinates inside another Space mean a membership change, which only node move performs. */
function updateOverlapNext(
  workspace: NodeControlWorkspace,
  node: NodeControlNode,
  given: UpdateNodeInput['frame'],
  spaceId: string | null,
  spaceIds: string[],
): string[] {
  const own = new Set(
    spaceId ? [spaceId, ...collectAncestorSpaces(workspace.spaces, spaceId).map(s => s.id)] : [],
  )
  // The geometry the caller gave, as written values (sizes after clamping), in option form.
  const written = { ...node.position, width: node.width, height: node.height }
  const frame = (['x', 'y', 'width', 'height'] as const)
    .filter(key => given?.[key] !== undefined && given[key] !== null)
    .map(key => ` --${key} ${written[key]}`)
    .join('')
  return [
    ...spaceIds
      .filter(id => !own.has(id))
      .slice(0, 1)
      .map(id => `opencove node move --node ${node.id} --to ${id}`),
    `opencove node update --node ${node.id}${frame} --allow-overlap`,
  ]
}

function updateKindData(
  node: NodeControlNode,
  kind: UpdateNodeInput['kind'],
  data: Record<string, unknown>,
): unknown | null {
  if (kind === 'agent' || kind === 'terminal' || isFilesystemNodeKind(kind)) {
    return node.task
  }
  const current =
    node.task && typeof node.task === 'object' ? (node.task as Record<string, unknown>) : {}
  if (kind === 'note') {
    return { ...current, ...(typeof data.text === 'string' ? { text: data.text } : {}) }
  }

  if (kind === 'task') {
    return {
      ...current,
      ...(typeof data.requirement === 'string' ? { requirement: data.requirement } : {}),
      ...normalizeTaskPriorityUpdate(data.priority),
      ...normalizeTaskStatusUpdate(data.status),
      ...(Array.isArray(data.tags)
        ? { tags: data.tags.filter((item): item is string => typeof item === 'string') }
        : {}),
      updatedAt: new Date().toISOString(),
    }
  }

  const urlUpdate =
    typeof data.url === 'string' ? { url: normalizeWebsiteUrlForUpdate(data.url) } : {}
  const sessionUpdate = normalizeWebsiteSessionUpdate(data.sessionMode, data.profileId)
  return {
    ...current,
    ...urlUpdate,
    ...(typeof data.pinned === 'boolean' ? { pinned: data.pinned } : {}),
    ...sessionUpdate,
  }
}

function normalizeTaskPriorityUpdate(value: unknown): { priority?: string } {
  if (value === null || value === undefined) {
    return {}
  }
  if (value === 'low' || value === 'medium' || value === 'high' || value === 'urgent') {
    return { priority: value }
  }
  throw createAppError('common.invalid_input', { debugMessage: 'Invalid task priority.' })
}

function normalizeTaskStatusUpdate(value: unknown): { status?: string } {
  if (value === null || value === undefined) {
    return {}
  }
  if (value === 'todo' || value === 'doing' || value === 'ai_done' || value === 'done') {
    return { status: value }
  }
  throw createAppError('common.invalid_input', { debugMessage: 'Invalid task status.' })
}

function normalizeWebsiteUrlForUpdate(value: string): string {
  const resolved = resolveWebsiteNavigationUrl(value)
  if (!resolved.url) {
    throw createAppError('common.invalid_input', {
      debugMessage: resolved.error ?? 'Invalid website URL.',
    })
  }
  return resolved.url
}

function normalizeWebsiteSessionUpdate(
  sessionMode: unknown,
  profileId: unknown,
): { sessionMode?: string; profileId?: string | null } {
  if (sessionMode === null || sessionMode === undefined) {
    return profileId !== undefined
      ? { profileId: typeof profileId === 'string' ? profileId.trim() || null : null }
      : {}
  }
  if (sessionMode !== 'shared' && sessionMode !== 'incognito' && sessionMode !== 'profile') {
    throw createAppError('common.invalid_input', { debugMessage: 'Invalid website session mode.' })
  }
  const normalizedProfileId = typeof profileId === 'string' ? profileId.trim() || null : null
  return {
    sessionMode: sessionMode === 'profile' && !normalizedProfileId ? 'shared' : sessionMode,
    profileId: sessionMode === 'profile' ? normalizedProfileId : null,
  }
}
