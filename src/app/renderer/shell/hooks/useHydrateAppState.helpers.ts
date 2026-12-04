import { requireManagedClaudeWorkerSupport } from '@contexts/workspace/presentation/renderer/utils/managedClaudeWorkerSupport'
import { canAcceptCanonicalState } from '@contexts/workspace/presentation/renderer/utils/persistence/publicationState'
import { requestCanonicalRefresh } from '@contexts/workspace/presentation/renderer/utils/persistence/canonicalRefresh'
import type { PersistedStateReadResult } from '@contexts/workspace/presentation/renderer/utils/persistence/read'
import {
  confirmManagedClaudeRuntime,
  projectManagedClaudeRuntimeData,
} from '@contexts/workspace/presentation/renderer/utils/managedClaudeProjection'
import type { Node } from '@xyflow/react'
import type { PrepareOrReviveSessionResult, PreparedRuntimeNodeResult } from '@shared/contracts/dto'
import type {
  PersistedWorkspaceState,
  TerminalNodeData,
  WorkspaceState,
} from '@contexts/workspace/presentation/renderer/types'
import type { AgentSettings } from '@contexts/settings/domain/agentSettings'
import { sanitizeWorkspaceSpaces } from '@contexts/workspace/presentation/renderer/utils/workspaceSpaces'
import { toRuntimeNodes } from '@contexts/workspace/presentation/renderer/utils/nodeTransform'
import { mergeScrollbackSnapshots } from '@contexts/workspace/presentation/renderer/components/terminalNode/scrollback'
import { hydrateAgentNode } from '@contexts/agent/presentation/renderer/hydrateAgentNode'
import { isResumeSessionBindingVerified } from '@contexts/agent/domain/agentResumeBinding'
import { repairRuntimeNodeFrame } from './runtimeNodeFrameRepair'
import { resolveNodeInitialTerminalPtyGeometry } from '@contexts/workspace/domain'
import { isRemoteNodeWorkerBinding } from '@shared/types/nodeWorkerBinding'
import { mapWithConcurrency } from '@shared/utils/mapWithConcurrency'
import { toErrorMessage } from '../utils/format'

export function toShellWorkspaceState(
  workspace: PersistedWorkspaceState,
  options?: { dropRuntimeSessionIds?: boolean },
): WorkspaceState {
  const dropRuntimeSessionIds = options?.dropRuntimeSessionIds === true
  const runtimeNodes = toRuntimeNodes(workspace)
    .map(repairRuntimeNodeFrame)
    .map(node => {
      if (node.data.kind !== 'agent') {
        return node
      }

      return {
        ...node,
        data: {
          ...node.data,
          scrollback: null,
        },
      }
    })
  const nodes = dropRuntimeSessionIds
    ? runtimeNodes.map(node => {
        if (node.data.kind !== 'terminal' && node.data.kind !== 'agent') {
          return node
        }

        return {
          ...node,
          data: {
            ...node.data,
            runtimeSessionBinding: {
              phase: 'preparing' as const,
              sessionId: node.data.sessionId || null,
            },
            sessionId: '',
          },
        }
      })
    : runtimeNodes
  const validNodeIds = new Set(nodes.map(node => node.id))
  const sanitizedSpaces = sanitizeWorkspaceSpaces(
    workspace.spaces.map(space => ({
      ...space,
      nodeIds: space.nodeIds.filter(nodeId => validNodeIds.has(nodeId)),
    })),
  )
  const hasActiveSpace =
    workspace.activeSpaceId !== null &&
    sanitizedSpaces.some(space => space.id === workspace.activeSpaceId && !space.parentSpaceId)

  return {
    id: workspace.id,
    name: workspace.name,
    iconId: workspace.iconId ?? null,
    path: workspace.path,
    worktreesRoot: workspace.worktreesRoot,
    pullRequestBaseBranchOptions: workspace.pullRequestBaseBranchOptions ?? [],
    environmentVariables: workspace.environmentVariables ?? {},
    nodes,
    viewport: {
      x: workspace.viewport.x,
      y: workspace.viewport.y,
      zoom: workspace.viewport.zoom,
    },
    isMinimapVisible: workspace.isMinimapVisible,
    spaces: sanitizedSpaces,
    activeSpaceId: hasActiveSpace ? workspace.activeSpaceId : null,
    spaceArchiveRecords: workspace.spaceArchiveRecords,
  }
}

export function requiresRuntimeHydration(node: Node<TerminalNodeData>): boolean {
  return node.data.kind === 'terminal' || node.data.kind === 'agent'
}

function mergeHydratedAgentData(
  currentAgent: TerminalNodeData['agent'],
  hydratedAgent: TerminalNodeData['agent'],
): TerminalNodeData['agent'] {
  if (!currentAgent || !hydratedAgent) {
    return hydratedAgent ? { ...hydratedAgent, taskId: currentAgent?.taskId ?? null } : null
  }
  const preserveCurrentBinding =
    isResumeSessionBindingVerified(currentAgent) &&
    (!isResumeSessionBindingVerified(hydratedAgent) ||
      currentAgent.resumeSessionId !== hydratedAgent.resumeSessionId)

  return {
    ...currentAgent,
    provider: hydratedAgent.provider,
    prompt: hydratedAgent.prompt,
    model: hydratedAgent.model,
    effectiveModel: hydratedAgent.effectiveModel,
    launchMode: preserveCurrentBinding ? currentAgent.launchMode : hydratedAgent.launchMode,
    resumeSessionId: preserveCurrentBinding
      ? currentAgent.resumeSessionId
      : hydratedAgent.resumeSessionId,
    resumeSessionIdVerified: preserveCurrentBinding
      ? currentAgent.resumeSessionIdVerified
      : hydratedAgent.resumeSessionIdVerified,
    executionDirectory:
      currentAgent.executionDirectory.trim().length > 0
        ? currentAgent.executionDirectory
        : hydratedAgent.executionDirectory,
    expectedDirectory:
      currentAgent.expectedDirectory && currentAgent.expectedDirectory.trim().length > 0
        ? currentAgent.expectedDirectory
        : hydratedAgent.expectedDirectory,
    directoryMode: currentAgent.directoryMode,
    customDirectory: currentAgent.customDirectory,
    shouldCreateDirectory: currentAgent.shouldCreateDirectory,
    taskId: currentAgent.taskId,
  }
}

export function mergeHydratedNode(
  currentNode: Node<TerminalNodeData>,
  hydratedNode: Node<TerminalNodeData>,
): Node<TerminalNodeData> {
  if (currentNode.id !== hydratedNode.id) {
    return currentNode
  }

  const hydratedScrollback =
    hydratedNode.data.kind === 'agent' ? null : (hydratedNode.data.scrollback ?? null)
  const preservedTerminalScrollback =
    hydratedScrollback && hydratedScrollback.length > 0
      ? hydratedScrollback
      : (currentNode.data.scrollback ?? null)

  const merged = {
    ...currentNode,
    data: {
      ...currentNode.data,
      managedClaudeBindingObservation: hydratedNode.data.managedClaudeBindingObservation,
      kind: hydratedNode.data.kind,
      title: hydratedNode.data.kind === 'agent' ? hydratedNode.data.title : currentNode.data.title,
      sessionId: hydratedNode.data.sessionId,
      runtimeSessionBinding: hydratedNode.data.runtimeSessionBinding,
      isLiveSessionReattach: hydratedNode.data.isLiveSessionReattach === true,
      profileId: hydratedNode.data.profileId ?? currentNode.data.profileId ?? null,
      runtimeKind: hydratedNode.data.runtimeKind ?? currentNode.data.runtimeKind,
      terminalGeometry: hydratedNode.data.terminalGeometry ?? currentNode.data.terminalGeometry,
      workerBinding: hydratedNode.data.workerBinding ?? currentNode.data.workerBinding ?? null,
      agentOverlay: hydratedNode.data.agentOverlay,
      status: hydratedNode.data.status,
      startedAt: hydratedNode.data.startedAt,
      endedAt: hydratedNode.data.endedAt,
      exitCode: hydratedNode.data.exitCode,
      lastError: hydratedNode.data.lastError,
      recoveryIssue: hydratedNode.data.recoveryIssue ?? currentNode.data.recoveryIssue ?? null,
      scrollback: hydratedNode.data.kind === 'agent' ? null : preservedTerminalScrollback,
      agent: mergeHydratedAgentData(currentNode.data.agent, hydratedNode.data.agent),
    },
  }
  const projected = projectManagedClaudeRuntimeData(currentNode.id, merged.data)
  return projected ? { ...merged, data: projected } : currentNode
}

export function resolveTerminalHydrationCwd(
  node: Node<TerminalNodeData>,
  workspacePath: string,
): string {
  if (node.data.kind !== 'terminal') {
    return workspacePath
  }

  const executionDirectory =
    typeof node.data.executionDirectory === 'string' ? node.data.executionDirectory.trim() : ''
  if (executionDirectory.length > 0) {
    return executionDirectory
  }

  const expectedDirectory =
    typeof node.data.expectedDirectory === 'string' ? node.data.expectedDirectory.trim() : ''
  if (expectedDirectory.length > 0) {
    return expectedDirectory
  }

  return workspacePath
}

function toHydratedRuntimeNode(
  currentNode: Node<TerminalNodeData>,
  preparedNode: PreparedRuntimeNodeResult,
): Node<TerminalNodeData> {
  const hydratedTerminalAgentOverlay =
    currentNode.data.kind === 'terminal' &&
    preparedNode.kind === 'terminal' &&
    preparedNode.sessionId.trim().length > 0 &&
    preparedNode.lastError === null &&
    currentNode.data.agentOverlay
      ? {
          provider: currentNode.data.agentOverlay.provider,
          status: 'standby' as const,
          startedAtMs: Date.now(),
        }
      : currentNode.data.agentOverlay

  return {
    ...currentNode,
    data: {
      ...currentNode.data,
      managedClaudeBindingObservation:
        preparedNode.managedClaudeBinding ?? preparedNode.managedClaudeLifecycle?.binding,
      kind: preparedNode.kind,
      title: preparedNode.title,
      sessionId: preparedNode.sessionId,
      runtimeSessionBinding:
        preparedNode.sessionId === currentNode.data.sessionId
          ? undefined
          : { phase: 'publishing', sessionId: preparedNode.sessionId },
      isLiveSessionReattach: preparedNode.isLiveSessionReattach === true,
      profileId: preparedNode.profileId ?? currentNode.data.profileId ?? null,
      runtimeKind: preparedNode.runtimeKind ?? currentNode.data.runtimeKind,
      status: preparedNode.status as TerminalNodeData['status'],
      startedAt: preparedNode.startedAt,
      endedAt: preparedNode.endedAt,
      exitCode: preparedNode.exitCode,
      lastError: preparedNode.lastError,
      recoveryIssue: preparedNode.recoveryIssue ?? null,
      scrollback: preparedNode.kind === 'agent' ? null : preparedNode.scrollback,
      executionDirectory: preparedNode.executionDirectory ?? currentNode.data.executionDirectory,
      expectedDirectory: preparedNode.expectedDirectory ?? currentNode.data.expectedDirectory,
      terminalGeometry: preparedNode.terminalGeometry ?? currentNode.data.terminalGeometry ?? null,
      workerBinding: preparedNode.workerBinding ?? currentNode.data.workerBinding ?? null,
      agentOverlay: hydratedTerminalAgentOverlay,
      agent:
        currentNode.data.kind === 'agent' || preparedNode.kind === 'agent'
          ? ({
              ...(currentNode.data.agent ?? {}),
              ...(preparedNode.agent ?? {}),
            } as TerminalNodeData['agent'])
          : null,
      task: currentNode.data.task,
      note: currentNode.data.note,
      image: currentNode.data.image,
      document: currentNode.data.document,
      website: currentNode.data.website,
    },
  }
}

async function hydrateRuntimeNodeLocally({
  node,
  workspacePath,
  agentSettings,
}: {
  node: Node<TerminalNodeData>
  workspacePath: string
  agentSettings: AgentSettings
}): Promise<Node<TerminalNodeData>> {
  const existingSessionId =
    typeof node.data.sessionId === 'string' ? node.data.sessionId.trim() : ''
  if (existingSessionId.length > 0) {
    try {
      const snapshot = await window.opencoveApi.pty.snapshot({ sessionId: existingSessionId })
      const liveScrollback = typeof snapshot?.data === 'string' ? snapshot.data : ''
      return {
        ...node,
        data: {
          ...node.data,
          isLiveSessionReattach: true,
          scrollback:
            node.data.kind === 'agent'
              ? null
              : mergeScrollbackSnapshots(node.data.scrollback ?? '', liveScrollback),
        },
      }
    } catch {
      // fall through to runtime recovery
    }
  }

  if (node.data.kind === 'agent' && node.data.agent) {
    const hydratedAgentNode = await hydrateAgentNode({
      node,
      workspacePath,
      agentSettings,
    })

    return {
      ...hydratedAgentNode,
      data: {
        ...hydratedAgentNode.data,
        isLiveSessionReattach: false,
      },
    }
  }

  if (node.data.kind !== 'terminal') {
    return node
  }

  if (isRemoteNodeWorkerBinding(node.data.workerBinding)) {
    return {
      ...node,
      data: {
        ...node.data,
        sessionId: '',
        isLiveSessionReattach: false,
        lastError: null,
        recoveryIssue: 'remote_worker_unavailable',
      },
    }
  }

  try {
    const spawned = await window.opencoveApi.pty.spawn({
      canvasNodeId: node.id,
      cwd: resolveTerminalHydrationCwd(node, workspacePath),
      profileId: node.data.profileId ?? agentSettings.defaultTerminalProfileId ?? undefined,
      ...resolveNodeInitialTerminalPtyGeometry({
        width: node.data.width,
        height: node.data.height,
        terminalGeometry: node.data.terminalGeometry,
        terminalFontSize: agentSettings.terminalFontSize,
      }),
    })

    return {
      ...node,
      data: {
        ...node.data,
        sessionId: spawned.sessionId,
        isLiveSessionReattach: false,
        profileId: spawned.profileId,
        runtimeKind: spawned.runtimeKind,
        kind: 'terminal' as const,
        status: null,
        startedAt: null,
        endedAt: null,
        exitCode: null,
        lastError: null,
        scrollback: node.data.scrollback,
        agent: null,
        task: null,
      },
    }
  } catch {
    return {
      ...node,
      data: {
        ...node.data,
        isLiveSessionReattach: false,
      },
    }
  }
}

function readControlSurfaceInvoke() {
  return window.opencoveApi?.controlSurface?.invoke
}

/**
 * Prepares one runtime node through the Worker (`session.prepareOrRevive`), or locally when there
 * is no Worker to ask. The hydration of a workspace and the recovery of a node that could not start
 * (#427) both go through it, so a node is prepared the same way whenever it is.
 */
export async function prepareRuntimeNode({
  workspaceId,
  workspacePath,
  node,
  agentSettings,
  shouldRequireWorker,
  isCancelled = () => false,
  onNodePrepared,
}: {
  workspaceId: string
  workspacePath: string
  node: Node<TerminalNodeData>
  agentSettings: AgentSettings
  shouldRequireWorker: boolean
  isCancelled?: () => boolean
  onNodePrepared?: (node: Node<TerminalNodeData>) => void
}): Promise<Node<TerminalNodeData> | null> {
  const controlSurfaceInvoke = readControlSurfaceInvoke()
  if (isCancelled()) {
    return null
  }
  let hydratedNode: Node<TerminalNodeData> | null = null
  if (typeof controlSurfaceInvoke === 'function') {
    try {
      if (node.data.agent?.provider === 'claude-code') {
        await requireManagedClaudeWorkerSupport(node.data.agent.provider)
        if (isCancelled()) {
          return null
        }
      }
      const prepared = await controlSurfaceInvoke<PrepareOrReviveSessionResult>({
        kind: 'command',
        id: 'session.prepareOrRevive',
        clientFeatures: { managedClaudeResumeBindingV1: true },
        payload: { workspaceId, nodeIds: [node.id] },
      })
      const result = prepared.nodes?.find(candidate => candidate.nodeId === node.id)
      if (result) {
        hydratedNode = toHydratedRuntimeNode(node, result)
        const data = await confirmManagedClaudeRuntime(node.id, hydratedNode.data)
        hydratedNode = data ? { ...hydratedNode, data } : null
      }
    } catch (error) {
      if (shouldRequireWorker) {
        hydratedNode = {
          ...node,
          data: {
            ...node.data,
            sessionId: '',
            runtimeSessionBinding: {
              phase: 'preparing',
              sessionId: node.data.sessionId || null,
            },
            lastError: toErrorMessage(error),
          },
        }
      }
    }
  }
  if (!hydratedNode && !shouldRequireWorker && !isCancelled()) {
    hydratedNode = await hydrateRuntimeNodeLocally({
      node,
      workspacePath,
      agentSettings,
    })
  }
  if (hydratedNode && !isCancelled()) {
    onNodePrepared?.(hydratedNode)
  }
  return hydratedNode
}

export async function prepareWorkspaceRuntimeNodes({
  workspace,
  agentSettings,
  nodeIds,
  workerOnly,
  onNodePrepared,
  isCancelled = () => false,
}: {
  workspace: PersistedWorkspaceState
  agentSettings: AgentSettings
  nodeIds?: string[] | null
  workerOnly?: boolean
  onNodePrepared?: (node: Node<TerminalNodeData>) => void
  isCancelled?: () => boolean
}): Promise<Node<TerminalNodeData>[]> {
  const runtimeNodes = toRuntimeNodes(workspace)
    .filter(requiresRuntimeHydration)
    .filter(node => !nodeIds || nodeIds.includes(node.id))

  if (runtimeNodes.length === 0) {
    return []
  }

  const shouldRequireWorker = workerOnly ?? typeof readControlSurfaceInvoke() === 'function'
  const preparedNodes = await mapWithConcurrency(runtimeNodes, 4, async node =>
    prepareRuntimeNode({
      workspaceId: workspace.id,
      workspacePath: workspace.path,
      node,
      agentSettings,
      shouldRequireWorker,
      isCancelled,
      onNodePrepared,
    }),
  )
  return preparedNodes.filter((node): node is Node<TerminalNodeData> => node !== null)
}

export async function hydrateRuntimeNode({
  node,
  workspacePath,
  agentSettings,
}: {
  node: Node<TerminalNodeData>
  workspacePath: string
  agentSettings: AgentSettings
}): Promise<Node<TerminalNodeData>> {
  return await hydrateRuntimeNodeLocally({ node, workspacePath, agentSettings })
}

export function canAcceptHydrationSnapshot(snapshot: PersistedStateReadResult): boolean {
  if (
    !snapshot.state ||
    !snapshot.isPersisted ||
    canAcceptCanonicalState(snapshot.state, snapshot.revision)
  ) {
    return true
  }
  requestCanonicalRefresh({ reason: 'uncertain' })
  return false
}
