import type { Node } from '@xyflow/react'
import type { LabelColor } from '@shared/types/labelColor'
import type {
  TerminalNodeData,
  WorkspaceNodeKind,
  WorkspaceSpaceRect,
  WorkspaceSpaceState,
} from '../../../types'
import { resolveAgentPresentationProvider } from '../../../utils/agentPresentation'
import { collectSpaceNodeIds } from '../../../utils/canvasCollapse'
import { getPresentedNodeSize } from '../../../utils/canvasInteractionLayout'
import { resolveWindowSignal } from '../../../utils/windowSignal'
import type { SpaceVisual } from '../types'
import type { AgentNameWords } from '../../../utils/agentTitle'
import { agentTileTitle, type FarTile } from '../view/farTiles'

export interface SpaceCardAgent {
  id: string
  title: string
  provider: NonNullable<FarTile['provider']>
  data: TerminalNodeData
}

/** One Space drawn as a card that stands for its windows, in canvas coordinates. */
export interface SpaceCard {
  id: string
  name: string
  labelColor: LabelColor | null
  rect: WorkspaceSpaceRect
  /** Everyone who needs you first, then failures, then work, then the rest; each in reading order. */
  agents: SpaceCardAgent[]
  /** The windows that are not agents, most frequent kind first. */
  counts: { kind: WorkspaceNodeKind; count: number }[]
  /** Where its windows are, as fractions of the card. */
  outlines: { id: string; left: number; top: number; width: number; height: number }[]
}

function agentRank(data: TerminalNodeData): number {
  const signal = resolveWindowSignal(data)
  return signal === null ? 3 : ['waiting', 'failed', 'working'].indexOf(signal)
}

/** Only the outermost Spaces are cards; what their child Spaces hold is listed with them. */
export function buildSpaceCards(
  spaceVisuals: readonly SpaceVisual[],
  spaces: readonly WorkspaceSpaceState[],
  nodes: readonly Node<TerminalNodeData>[],
  framePreview: ReadonlyMap<string, WorkspaceSpaceRect> | null,
  words: AgentNameWords,
): SpaceCard[] {
  const drawnIds = new Set(spaceVisuals.map(space => space.id))
  return spaceVisuals
    .filter(space => space.parentSpaceId === null || !drawnIds.has(space.parentSpaceId))
    .map(space => {
      const rect = framePreview?.get(space.id) ?? space.rect
      const ownedIds = collectSpaceNodeIds(space.id, [...spaces])
      const owned = nodes
        .filter(node => ownedIds.has(node.id) && !node.hidden)
        .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
      const agents: SpaceCardAgent[] = []
      const counts = new Map<WorkspaceNodeKind, number>()
      for (const node of owned) {
        const provider = resolveAgentPresentationProvider(node.data)
        if (provider) {
          const title = agentTileTitle(nodes, node, provider, words)
          agents.push({ id: node.id, title, provider, data: node.data })
        } else {
          counts.set(node.data.kind, (counts.get(node.data.kind) ?? 0) + 1)
        }
      }
      return {
        id: space.id,
        name: space.name,
        labelColor: space.labelColor,
        rect,
        agents: agents.sort((a, b) => agentRank(a.data) - agentRank(b.data)),
        counts: [...counts]
          .map(([kind, count]) => ({ kind, count }))
          .sort((a, b) => b.count - a.count),
        outlines: owned.map(node => {
          const size = getPresentedNodeSize(node.data)
          return {
            id: node.id,
            left: (node.position.x - rect.x) / rect.width,
            top: (node.position.y - rect.y) / rect.height,
            width: size.width / rect.width,
            height: size.height / rect.height,
          }
        }),
      }
    })
}
