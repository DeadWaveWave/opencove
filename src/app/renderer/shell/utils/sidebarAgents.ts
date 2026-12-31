import type { Node } from '@xyflow/react'
import {
  resolveAgentPresentation,
  resolveAgentPresentationProvider,
} from '@contexts/workspace/presentation/renderer/utils/agentPresentation'
import { isLabelColor, type LabelColor } from '@shared/types/labelColor'
import type {
  TerminalNodeData,
  WorkspaceSpaceState,
  WorkspaceState,
} from '@contexts/workspace/presentation/renderer/types'
import {
  findLinkedTaskTitleForAgent,
  resolveAgentDisplayLabel,
} from '@contexts/workspace/presentation/renderer/utils/agentTitle'
import { resolveAgentTreatedProvider } from '@contexts/workspace/presentation/renderer/utils/terminalAgentOverlay'

export type SidebarAgentStatus = 'working' | 'waiting' | 'standby'

/** Keys the Agents that ended a turn you have not answered (docs/ui/AGENT_ISLAND.md). */
export function agentAttentionKey(workspaceId: string, nodeId: string): string {
  return `${workspaceId}\u0000${nodeId}`
}

const NO_ONE_NEEDS_YOU: ReadonlyMap<string, number> = new Map()

/**
 * Since when an Agent has waited for you because you have not answered the turn it ended, or
 * undefined. Only an Agent in standby can: working, blocked on a prompt or gone outranks the card.
 */
export function resolveNeedsYouSinceMs(
  workspaceId: string,
  node: Node<TerminalNodeData>,
  needsYou: ReadonlyMap<string, number>,
): number | undefined {
  return resolveAgentPresentation(node.data).status === 'standby'
    ? needsYou.get(agentAttentionKey(workspaceId, node.id))
    : undefined
}

export interface SidebarAgentItemModel {
  node: Node<TerminalNodeData>
  displayTitle: string
  /** The title follows a linked task's, never the agent's own session title. */
  followsLinkedTask?: boolean
  effectiveLabelColor: LabelColor | null
  owningSpace: WorkspaceSpaceState | null
  status: SidebarAgentStatus
  blockedReason?: import('@shared/contracts/dto/agentRunState').AgentRunSnapshot['blockedReason']
  /** Set when a standby Agent waits because you have not answered its turn: since when. */
  needsYouSinceMs?: number
  sidebarHidden?: boolean
  sidebarHiddenBySpace?: boolean
}

export function resolveSidebarAgentStatus(
  runtimeStatus: TerminalNodeData['status'],
): SidebarAgentStatus {
  if (runtimeStatus === null) {
    return 'working'
  }

  if (runtimeStatus === 'running' || runtimeStatus === 'restoring') {
    return 'working'
  }

  if (runtimeStatus === 'waiting') {
    return 'waiting'
  }

  return 'standby'
}

export function getWorkspaceAgents(workspace: WorkspaceState): Array<Node<TerminalNodeData>> {
  return workspace.nodes
    .filter(node => resolveAgentPresentation(node.data).isAgent)
    .sort((left, right) => {
      const leftSortOrder =
        typeof left.data.sidebarSortOrder === 'number' &&
        Number.isFinite(left.data.sidebarSortOrder)
          ? Math.floor(left.data.sidebarSortOrder)
          : null
      const rightSortOrder =
        typeof right.data.sidebarSortOrder === 'number' &&
        Number.isFinite(right.data.sidebarSortOrder)
          ? Math.floor(right.data.sidebarSortOrder)
          : null

      if (leftSortOrder !== null || rightSortOrder !== null) {
        if (leftSortOrder === null) {
          return 1
        }
        if (rightSortOrder === null) {
          return -1
        }
        if (leftSortOrder !== rightSortOrder) {
          return leftSortOrder - rightSortOrder
        }
      }

      const leftTime = left.data.startedAt ? Date.parse(left.data.startedAt) : 0
      const rightTime = right.data.startedAt ? Date.parse(right.data.startedAt) : 0
      return rightTime - leftTime
    })
}

/**
 * `needsYou` holds the Agents whose turn you have not answered, keyed by `agentAttentionKey` and
 * valued by when they started waiting; those still in standby show as waiting for you.
 */
export function buildSidebarAgentItems(
  workspace: WorkspaceState,
  needsYou: ReadonlyMap<string, number> = NO_ONE_NEEDS_YOU,
): SidebarAgentItemModel[] {
  const spaceByNodeId = buildSpaceByNodeId(workspace.spaces)

  return getWorkspaceAgents(workspace).map(node => {
    const linkedTaskTitle = findLinkedTaskTitleForAgent(
      workspace.nodes,
      node.id,
      node.data.agent?.taskId ?? null,
    )
    const provider = resolveAgentTreatedProvider(node)
    const status = resolveSidebarAgentStatus(resolveAgentPresentation(node.data).status)
    const needsYouSinceMs = resolveNeedsYouSinceMs(workspace.id, node, needsYou)

    return {
      node,
      ...(linkedTaskTitle ? { followsLinkedTask: true } : {}),
      displayTitle:
        node.data.kind === 'agent' && node.data.agent
          ? resolveAgentDisplayLabel({
              provider: node.data.agent.provider,
              linkedTaskTitle,
              fallbackTitle: node.data.title,
              preferFallbackTitle: node.data.titlePinnedByUser === true,
              titleIsLiteral: node.data.titleIsLiteral === true,
            })
          : provider
            ? resolveAgentDisplayLabel({
                provider,
                linkedTaskTitle: null,
                fallbackTitle: node.data.title,
                preferFallbackTitle: node.data.titlePinnedByUser === true,
                titleIsLiteral: node.data.titleIsLiteral === true,
              })
            : node.data.title,
      ...(resolveAgentPresentation(node.data).observation?.blockedReason
        ? { blockedReason: resolveAgentPresentation(node.data).observation?.blockedReason }
        : {}),
      effectiveLabelColor: resolveEffectiveLabelColor(node),
      owningSpace: spaceByNodeId.get(node.id) ?? null,
      ...(needsYouSinceMs === undefined
        ? { status }
        : { status: 'waiting' as const, needsYouSinceMs }),
    }
  })
}

function buildSpaceByNodeId(spaces: WorkspaceSpaceState[]): Map<string, WorkspaceSpaceState> {
  const map = new Map<string, WorkspaceSpaceState>()

  for (const space of spaces) {
    for (const nodeId of space.nodeIds) {
      if (!map.has(nodeId)) {
        map.set(nodeId, space)
      }
    }
  }

  return map
}

function resolveEffectiveLabelColor(node: Node<TerminalNodeData>): LabelColor | null {
  const overrideRaw = (node.data.labelColorOverride ?? null) as unknown
  if (overrideRaw === 'none') {
    return null
  }

  if (isLabelColor(overrideRaw)) {
    return overrideRaw
  }

  return null
}

const projectSignatures = new WeakMap<WorkspaceState, string>()

function projectSignature(workspace: WorkspaceState): string {
  // A write replaces only the project it touches, so the others keep their signature.
  const cached = projectSignatures.get(workspace)
  if (cached !== undefined) {
    return cached
  }
  const signature = JSON.stringify([
    workspace.id,
    workspace.name,
    workspace.iconId ?? null,
    workspace.path,
    workspace.activeSpaceId,
    // A Space's frame is drawn by its minimap, and the windows it holds are only read through each
    // agent's owning Space below.
    workspace.spaces.map(({ rect: _rect, nodeIds: _nodeIds, ...space }) => space),
    buildSidebarAgentItems(workspace).map(item => [
      item.node.id,
      item.displayTitle,
      item.effectiveLabelColor,
      item.owningSpace?.id ?? null,
      // Not `item.status`: the row tells an agent that ended or failed from an idle one.
      resolveAgentPresentation(item.node.data).status,
      item.blockedReason ?? null,
      item.needsYouSinceMs ?? null,
      item.node.data.startedAt,
      // The two providers coincide for every row today; both are read, so both are signed.
      [resolveAgentTreatedProvider(item.node), resolveAgentPresentationProvider(item.node.data)],
    ]),
  ])
  projectSignatures.set(workspace, signature)
  return signature
}

/**
 * Everything the sidebar tree reads of the documents, as a string: each project's identity and
 * Spaces (all of a Space but its frame and its window list) and, for each agent, what its row
 * shows, derived by the code that builds the rows. Which agents wait for you is not in it: the
 * sidebar reads that itself, from the attention store, each time it renders. Window geometry, a plain window's title and
 * terminal output are not in it, so a write to them leaves it as it was.
 */
export function sidebarSignature(workspaces: readonly WorkspaceState[]): string {
  return workspaces.map(projectSignature).join('\n')
}
