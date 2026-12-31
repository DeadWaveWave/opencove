import { hasRecordedAgentExit } from '@contexts/agent/domain'
import { isRetiredManagedNode } from '@contexts/workspace/presentation/renderer/utils/persistence/publicationState'
import { projectOwnedManagedClaudeNode } from '@shared/sync/managedClaudeResumeProjection'
import { rebaseGuardedSpaceMembershipForSync } from './rebaseGuardedSpaceMembershipForSync'
import { rebaseGuardedNodesForSync } from './rebaseGuardedNodesForSync'
import type { Node } from '@xyflow/react'
import type {
  PersistedWorkspaceState,
  TerminalNodeData,
  WorkspaceSpaceState,
  WorkspaceState,
} from '@contexts/workspace/presentation/renderer/types'
import { resolvedRuntimeSessionId } from '@contexts/workspace/presentation/renderer'
import { toRuntimeNodes } from '@contexts/workspace/presentation/renderer/utils/nodeTransform'
import { isNodeGuardedFromSyncOverwrite } from '@contexts/workspace/presentation/renderer/utils/syncNodeGuards'
import { repairRuntimeNodeFrame } from '../runtimeNodeFrameRepair'
import { mergeRuntimeSessionBinding } from './runtimeSessionBinding'
import {
  areSpaceArchiveRecordsEquivalent,
  areStringArraysEqual,
  isWorkspaceSpaceBoundaryEqual,
  isNodeEquivalent,
  isWorkspaceSpaceRectEqual,
  shallowEqualRecord,
} from './mergeWorkspaceStateForSync.equality'

function mergeRuntimeNode(
  persistedNode: Node<TerminalNodeData>,
  existingNode: Node<TerminalNodeData> | undefined,
  baseNode: PersistedWorkspaceState['nodes'][number] | undefined,
): Node<TerminalNodeData> {
  if (!existingNode) {
    return persistedNode
  }

  const kind = persistedNode.data.kind
  // Persisted snapshots do not own the live terminal overlay. Keep its provider projection
  // together with the overlay until the explicit terminal lifecycle clears both.
  const activeTerminalOverlay =
    kind === 'terminal' ? (existingNode.data.agentOverlay ?? null) : null
  // The issue is about the session that this window holds or could not get back. It ends when another
  // client gives the node a session.
  const storedSessionId = persistedNode.data.sessionId.trim()
  const hasSessionOfAnotherClient =
    baseNode !== undefined &&
    storedSessionId !== '' &&
    storedSessionId !== (baseNode.sessionId?.trim() ?? '') &&
    storedSessionId !== existingNode.data.sessionId.trim()
  const activeRecoveryIssue = hasSessionOfAnotherClient
    ? null
    : (existingNode.data.recoveryIssue ?? null)
  // The Worker recorded how the session this renderer holds ended; a recovery issue guards a newer
  // incarnation, so it never masks an exit of the same session.
  const persistedExitWins = hasRecordedAgentExit(persistedNode.data, existingNode.data.sessionId)

  const nextNode: Node<TerminalNodeData> = {
    ...persistedNode,
    draggable: existingNode.draggable ?? persistedNode.draggable,
    selectable: existingNode.selectable ?? persistedNode.selectable,
    width: existingNode.width,
    height: existingNode.height,
    data: {
      ...persistedNode.data,
      scrollback: existingNode.data.scrollback ?? persistedNode.data.scrollback,
      terminalProviderHint: activeTerminalOverlay
        ? existingNode.data.terminalProviderHint
        : persistedNode.data.terminalProviderHint,
      agentOverlay: activeTerminalOverlay ?? persistedNode.data.agentOverlay,
      recoveryIssue: activeRecoveryIssue,
      ...(activeRecoveryIssue && !persistedExitWins
        ? {
            status: existingNode.data.status,
            startedAt: existingNode.data.startedAt,
            endedAt: existingNode.data.endedAt,
            exitCode: existingNode.data.exitCode,
            lastError: existingNode.data.lastError,
          }
        : {}),
      ...mergeRuntimeSessionBinding(persistedNode.data, existingNode.data, {
        preserveUnacknowledgedAgentBinding: baseNode === undefined,
        hasSessionOfAnotherClient,
      }),
    },
  }

  nextNode.data = projectOwnedManagedClaudeNode(persistedNode.data, nextNode.data)
  if (nextNode.data.runtimeSessionBinding?.phase === 'preparing') {
    nextNode.data.sessionId = existingNode.data.sessionId
  }
  const runtimeSessionId = resolvedRuntimeSessionId(nextNode.data)
  nextNode.data.agentRuntimeObservation =
    runtimeSessionId && runtimeSessionId === resolvedRuntimeSessionId(existingNode.data)
      ? (existingNode.data.agentRuntimeObservation ?? null)
      : null
  return isNodeEquivalent(nextNode, existingNode) ? existingNode : nextNode
}

export function toShellWorkspaceStateForSync(
  workspace: PersistedWorkspaceState,
  existingWorkspace: WorkspaceState | undefined,
  baseWorkspace?: PersistedWorkspaceState,
): WorkspaceState {
  const existingNodes = existingWorkspace?.nodes ?? []
  const baseNodeById = new Map(baseWorkspace?.nodes.map(node => [node.id, node] as const) ?? [])
  const rebasedWorkspace = rebaseGuardedNodesForSync(workspace, existingWorkspace, baseWorkspace)
  const persistedNodes = toRuntimeNodes(rebasedWorkspace).map(repairRuntimeNodeFrame)
  const existingNodeById = new Map(existingNodes.map(node => [node.id, node] as const))
  const persistedNodeIds = new Set(persistedNodes.map(node => node.id))

  const mergedNodeById = new Map<string, Node<TerminalNodeData>>()
  const mergedPersistedNodes = persistedNodes.map(node => {
    const mergedNode = mergeRuntimeNode(
      node,
      existingNodeById.get(node.id),
      baseNodeById.get(node.id),
    )
    mergedNodeById.set(node.id, mergedNode)
    return mergedNode
  })

  const extraRuntimeNodes = existingNodes.filter(
    node =>
      !isRetiredManagedNode(node.id) &&
      !persistedNodeIds.has(node.id) &&
      !baseNodeById.has(node.id) &&
      isNodeGuardedFromSyncOverwrite(node.id),
  )
  const extraRuntimeNodeIds = new Set(extraRuntimeNodes.map(node => node.id))

  const nodes = (() => {
    if (!existingNodes.length) {
      return [...mergedPersistedNodes, ...extraRuntimeNodes]
    }

    const orderedNodes: Array<Node<TerminalNodeData>> = []
    const usedNodeIds = new Set<string>()

    for (const node of existingNodes) {
      const merged = mergedNodeById.get(node.id)
      if (merged) {
        orderedNodes.push(merged)
        usedNodeIds.add(node.id)
        continue
      }

      if (extraRuntimeNodeIds.has(node.id)) {
        orderedNodes.push(node)
        usedNodeIds.add(node.id)
      }
    }

    for (const node of mergedPersistedNodes) {
      if (usedNodeIds.has(node.id)) {
        continue
      }

      orderedNodes.push(node)
      usedNodeIds.add(node.id)
    }

    return orderedNodes
  })()

  const resolvedNodes =
    existingWorkspace &&
    nodes.length === existingNodes.length &&
    nodes.every((node, index) => node === existingNodes[index])
      ? existingNodes
      : nodes

  const validNodeIds = new Set(resolvedNodes.map(node => node.id))

  const existingSpaceById = new Map(
    (existingWorkspace?.spaces ?? []).map(space => [space.id, space] as const),
  )

  const membershipSpaces = rebaseGuardedSpaceMembershipForSync(
    workspace,
    existingWorkspace,
    baseWorkspace,
    validNodeIds,
  )
  const mergedSpaces = membershipSpaces.map(space => {
    const existing = existingSpaceById.get(space.id) ?? null
    const nodeIds = space.nodeIds

    if (
      existing &&
      existing.name === space.name &&
      existing.directoryPath === space.directoryPath &&
      (existing.targetMountId ?? null) === (space.targetMountId ?? null) &&
      (existing.parentSpaceId ?? null) === (space.parentSpaceId ?? null) &&
      (existing.sortOrder ?? 0) === (space.sortOrder ?? 0) &&
      (existing.pinned === true) === (space.pinned === true) &&
      isWorkspaceSpaceBoundaryEqual(existing.boundary, space.boundary) &&
      existing.labelColor === space.labelColor &&
      isWorkspaceSpaceRectEqual(existing.rect, space.rect) &&
      areStringArraysEqual(existing.nodeIds, nodeIds)
    ) {
      return existing
    }

    return {
      ...space,
      nodeIds,
    } satisfies WorkspaceSpaceState
  })

  const existingSpaces = existingWorkspace?.spaces ?? []
  const sanitizedSpaces =
    existingWorkspace &&
    mergedSpaces.length === existingSpaces.length &&
    mergedSpaces.every((space, index) => space === existingSpaces[index])
      ? existingSpaces
      : mergedSpaces

  const hasActiveSpace =
    workspace.activeSpaceId !== null &&
    sanitizedSpaces.some(space => space.id === workspace.activeSpaceId && !space.parentSpaceId)

  const existingActiveSpaceId = existingWorkspace?.activeSpaceId ?? null
  const resolvedActiveSpaceId = existingWorkspace
    ? existingActiveSpaceId &&
      sanitizedSpaces.some(space => space.id === existingActiveSpaceId && !space.parentSpaceId)
      ? existingActiveSpaceId
      : null
    : hasActiveSpace
      ? workspace.activeSpaceId
      : null

  const pullRequestBaseBranchOptions = (() => {
    const existing = existingWorkspace?.pullRequestBaseBranchOptions ?? null
    const next = workspace.pullRequestBaseBranchOptions ?? []
    if (!existing || !areStringArraysEqual(existing, next)) {
      return next
    }

    return existing
  })()

  const viewport = (() => {
    const nextViewport = {
      x: existingWorkspace?.viewport.x ?? workspace.viewport.x,
      y: existingWorkspace?.viewport.y ?? workspace.viewport.y,
      zoom: existingWorkspace?.viewport.zoom ?? workspace.viewport.zoom,
    }

    if (
      existingWorkspace &&
      existingWorkspace.viewport.x === nextViewport.x &&
      existingWorkspace.viewport.y === nextViewport.y &&
      existingWorkspace.viewport.zoom === nextViewport.zoom
    ) {
      return existingWorkspace.viewport
    }

    return nextViewport
  })()

  const nextSpaceArchiveRecords = workspace.spaceArchiveRecords
  const spaceArchiveRecords =
    existingWorkspace &&
    areSpaceArchiveRecordsEquivalent(existingWorkspace.spaceArchiveRecords, nextSpaceArchiveRecords)
      ? existingWorkspace.spaceArchiveRecords
      : nextSpaceArchiveRecords

  const environmentVariables = (() => {
    const existing = existingWorkspace?.environmentVariables ?? undefined
    const next = workspace.environmentVariables ?? undefined
    if (!existing && !next) {
      return undefined
    }

    if (
      existing &&
      next &&
      shallowEqualRecord(existing as Record<string, string>, next as Record<string, string>)
    ) {
      return existing
    }

    return next
  })()

  const nextWorkspace: WorkspaceState = {
    id: workspace.id,
    name: workspace.name,
    iconId: workspace.iconId ?? null,
    path: workspace.path,
    worktreesRoot: workspace.worktreesRoot,
    pullRequestBaseBranchOptions,
    environmentVariables,
    nodes: resolvedNodes,
    viewport,
    isMinimapVisible: existingWorkspace?.isMinimapVisible ?? workspace.isMinimapVisible,
    spaces: sanitizedSpaces,
    activeSpaceId: resolvedActiveSpaceId,
    spaceArchiveRecords,
  }

  if (
    existingWorkspace &&
    existingWorkspace.name === nextWorkspace.name &&
    (existingWorkspace.iconId ?? null) === (nextWorkspace.iconId ?? null) &&
    existingWorkspace.path === nextWorkspace.path &&
    existingWorkspace.worktreesRoot === nextWorkspace.worktreesRoot &&
    areStringArraysEqual(
      existingWorkspace.pullRequestBaseBranchOptions ?? [],
      nextWorkspace.pullRequestBaseBranchOptions ?? [],
    ) &&
    existingWorkspace.environmentVariables === nextWorkspace.environmentVariables &&
    existingWorkspace.nodes === nextWorkspace.nodes &&
    existingWorkspace.viewport === nextWorkspace.viewport &&
    existingWorkspace.isMinimapVisible === nextWorkspace.isMinimapVisible &&
    existingWorkspace.spaces === nextWorkspace.spaces &&
    existingWorkspace.activeSpaceId === nextWorkspace.activeSpaceId &&
    existingWorkspace.spaceArchiveRecords === nextWorkspace.spaceArchiveRecords
  ) {
    return existingWorkspace
  }

  return nextWorkspace
}
