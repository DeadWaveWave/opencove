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
import { SPACE_NODE_PADDING } from '../../../utils/spaceLayout'
import { resolveWindowSignal } from '../../../utils/windowSignal'
import { WORKSPACE_ARRANGE_GAP_PX } from '../../../utils/workspaceArrange.shared'
import type { SpaceVisual } from '../types'
import type { AgentNameWords } from '../../../utils/agentTitle'
import { agentTileTitle, type FarTile } from '../view/farTiles'

/** Where a window stands on the floor plan, in fractions of the plan. */
export interface PlanPlace {
  left: number
  top: number
  width: number
  height: number
}

/** One window on the floor plan of its Space. */
export interface SpaceCardWindow {
  id: string
  place: PlanPlace
  /** The colour filter leaves this window out. */
  dimmed: boolean
  data: TerminalNodeData
}

export interface SpaceCardAgent extends SpaceCardWindow {
  title: string
  provider: NonNullable<FarTile['provider']>
}

/** One Space drawn as a district: its name over the floor plan of its windows. */
export interface SpaceCard {
  id: string
  name: string
  labelColor: LabelColor | null
  /** In canvas coordinates. */
  rect: WorkspaceSpaceRect
  /** Someone in it needs you. */
  waiting: boolean
  /** Everyone who needs you first, then failures, then work, then the rest; each in reading order. */
  agents: SpaceCardAgent[]
  /** The windows that are not agents, in reading order. */
  windows: SpaceCardWindow[]
  /** The same windows by kind, most frequent kind first. */
  counts: { kind: WorkspaceNodeKind; count: number }[]
}

function agentRank(data: TerminalNodeData): number {
  const signal = resolveWindowSignal(data)
  return signal === null ? 3 : ['waiting', 'failed', 'working'].indexOf(signal)
}

/** As a far tile reads it (buildFarTiles). */
function isFilteredOut(node: Node<TerminalNodeData>): boolean {
  return node.className?.split(/\s+/).includes('cove-node--filtered-out') === true
}

interface Bounds {
  left: number
  top: number
  right: number
  bottom: number
}

/** The most a window grows on each side: arranged windows stand this far from their shared middle. */
const HALF_GAP = WORKSPACE_ARRANGE_GAP_PX / 2
const PLAN_INSET = SPACE_NODE_PADDING - HALF_GAP

function boundsOf(node: Node<TerminalNodeData>): Bounds {
  const { width, height } = getPresentedNodeSize(node.data)
  const { x, y } = node.position
  return { left: x, top: y, right: x + width, bottom: y + height }
}

/**
 * Takes half of the gap on every side, so that neighbours share an edge. The style sheet cuts the
 * same small gap out of every block, which would be lost or uneven if it shrank with the canvas.
 */
function growToNeighbours(own: Bounds, others: readonly Bounds[]): Bounds {
  let [left, top, right, bottom] = [HALF_GAP, HALF_GAP, HALF_GAP, HALF_GAP]
  const half = (gap: number, most: number) => (gap < 0 ? most : Math.min(most, gap / 2))
  for (const other of others) {
    if (other === own) {
      continue
    }
    if (other.top < own.bottom && other.bottom > own.top) {
      left = half(own.left - other.right, left)
      right = half(other.left - own.right, right)
    }
    if (other.left < own.right && other.right > own.left) {
      top = half(own.top - other.bottom, top)
      bottom = half(other.top - own.bottom, bottom)
    }
  }
  return {
    left: own.left - left,
    top: own.top - top,
    right: own.right + right,
    bottom: own.bottom + bottom,
  }
}

const fraction = (value: number) => Math.min(1, Math.max(0, value))

/** A window's place on the plan, which is the Space without what its padding leaves around them. */
function placeOnPlan(bounds: Bounds, rect: WorkspaceSpaceRect): PlanPlace {
  const width = Math.max(1, rect.width - 2 * PLAN_INSET)
  const height = Math.max(1, rect.height - 2 * PLAN_INSET)
  const left = fraction((bounds.left - rect.x - PLAN_INSET) / width)
  const top = fraction((bounds.top - rect.y - PLAN_INSET) / height)
  return {
    left,
    top,
    width: fraction((bounds.right - rect.x - PLAN_INSET) / width) - left,
    height: fraction((bounds.bottom - rect.y - PLAN_INSET) / height) - top,
  }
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
      const bounds = owned.map(boundsOf)
      const agents: SpaceCardAgent[] = []
      const windows: SpaceCardWindow[] = []
      const counts = new Map<WorkspaceNodeKind, number>()
      owned.forEach((node, index) => {
        const window: SpaceCardWindow = {
          id: node.id,
          place: placeOnPlan(growToNeighbours(bounds[index]!, bounds), rect),
          dimmed: isFilteredOut(node),
          data: node.data,
        }
        const provider = resolveAgentPresentationProvider(node.data)
        if (provider) {
          agents.push({ ...window, title: agentTileTitle(nodes, node, provider, words), provider })
        } else {
          windows.push(window)
          counts.set(node.data.kind, (counts.get(node.data.kind) ?? 0) + 1)
        }
      })
      return {
        id: space.id,
        name: space.name,
        labelColor: space.labelColor,
        rect,
        waiting: agents.some(agent => resolveWindowSignal(agent.data) === 'waiting'),
        agents: agents.sort((a, b) => agentRank(a.data) - agentRank(b.data)),
        windows,
        counts: [...counts]
          .map(([kind, count]) => ({ kind, count }))
          .sort((a, b) => b.count - a.count),
      }
    })
}
