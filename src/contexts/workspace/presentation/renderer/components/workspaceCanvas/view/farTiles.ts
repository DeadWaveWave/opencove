import type { Node } from '@xyflow/react'
import type { AgentProvider } from '@contexts/settings/domain/agentSettings'
import type { LabelColor } from '@shared/types/labelColor'
import type { TerminalNodeData } from '../../../types'
import { resolveAgentPresentationProvider } from '../../../utils/agentPresentation'
import {
  findLinkedTaskTitleForAgent,
  resolveAgentName,
  type AgentNameWords,
} from '../../../utils/agentTitle'
import { resolveWindowKindFamily, type WindowKindFamily } from '../../../utils/windowKindFamily'

/** One window drawn as a card, in canvas coordinates. */
export interface FarTile {
  id: string
  family: WindowKindFamily
  title: string
  labelColor: LabelColor | null
  selected: boolean
  /** The colour filter leaves this window out. */
  dimmed: boolean
  provider: AgentProvider | null
  /** The window's own data: the same object until that window changes. */
  data: TerminalNodeData
  /** Of a task, the data of the agent that works on it, while that agent has a window. */
  linkedAgent?: TerminalNodeData
  x: number
  y: number
  width: number
  height: number
}

/** An agent's tile says what its window header says: the logo already names the provider. */
export function agentTileTitle(
  nodes: readonly Node<TerminalNodeData>[],
  node: Node<TerminalNodeData>,
  provider: AgentProvider,
  words: AgentNameWords,
): string {
  const linkedTaskTitle =
    node.data.kind === 'agent' && node.data.agent
      ? findLinkedTaskTitleForAgent(nodes, node.id, node.data.agent.taskId ?? null)
      : null
  return resolveAgentName(node.data, provider, linkedTaskTitle, words)
}

/** What a window is called wherever something stands for it: a card, or a beacon at the edge. */
export function windowTileTitle(
  nodes: readonly Node<TerminalNodeData>[],
  node: Node<TerminalNodeData>,
  words: AgentNameWords,
): string {
  const provider = resolveAgentPresentationProvider(node.data)
  return provider ? agentTileTitle(nodes, node, provider, words) : node.data.title
}

/** The parts of a card that name its window: the title, and the state in words, without its clock. */
export function windowCardNameIds(nodeId: string): { title: string; state: string } {
  return { title: `window-card-title-${nodeId}`, state: `window-card-state-${nodeId}` }
}

/** The colour filter leaves this window out. */
export function isFilteredOut({ className }: Node<TerminalNodeData>): boolean {
  return className?.split(/\s+/u).includes('cove-node--filtered-out') === true
}

function findLinkedAgent(
  nodes: readonly Node<TerminalNodeData>[],
  { task }: TerminalNodeData,
): TerminalNodeData | undefined {
  const id = task?.linkedAgentNodeId
  const data = id ? nodes.find(node => node.id === id)?.data : undefined
  return data?.agent ? data : undefined
}

/**
 * Collapsed windows keep their card (with its own far bands) and windows in a folded Space stay hidden: far view
 * only replaces what an expanded window would draw.
 */
export function buildFarTiles(
  nodes: readonly Node<TerminalNodeData>[],
  words: AgentNameWords,
): FarTile[] {
  return nodes.flatMap(node => {
    const presentation = node.data.collapsePresentation
    if (node.hidden || presentation?.collapsed || presentation?.spaceHidden) {
      return []
    }
    return [
      {
        id: node.id,
        family: resolveWindowKindFamily(node.data),
        title: windowTileTitle(nodes, node, words),
        labelColor:
          (node.data as TerminalNodeData & { effectiveLabelColor?: LabelColor | null })
            .effectiveLabelColor ?? null,
        selected: node.selected === true,
        dimmed: isFilteredOut(node),
        provider: resolveAgentPresentationProvider(node.data),
        data: node.data,
        linkedAgent: findLinkedAgent(nodes, node.data),
        x: node.position.x,
        y: node.position.y,
        width: node.width ?? node.measured?.width ?? node.data.width,
        height: node.height ?? node.measured?.height ?? node.data.height,
      },
    ]
  })
}
