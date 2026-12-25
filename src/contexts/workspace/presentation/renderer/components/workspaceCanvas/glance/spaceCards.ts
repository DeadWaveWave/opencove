import type { Node } from '@xyflow/react'
import type { LabelColor } from '@shared/types/labelColor'
import type {
  TerminalNodeData,
  WorkspaceNodeKind,
  WorkspaceSpaceRect,
  WorkspaceSpaceState,
} from '../../../types'
import { resolveAgentPresentationProvider } from '../../../utils/agentPresentation'
import type { AgentNameWords } from '../../../utils/agentTitle'
import { collectSpaceNodeIds } from '../../../utils/canvasCollapse'
import { resolveWindowKindFamily } from '../../../utils/windowKindFamily'
import { resolveWindowSignal, type WindowSignal } from '../../../utils/windowSignal'
import type { SpaceVisual } from '../types'
import { isFilteredOut, windowTileTitle } from '../view/farTiles'

/** One window of a Space, wherever it stands in it. */
export interface SpaceCardWindow {
  id: string
  data: TerminalNodeData
  title: string
  /** The colour filter leaves this window out. */
  dimmed: boolean
}

/** One Space as one card: its name, the agents at work in it, and what else lies there. */
export interface SpaceCard {
  id: string
  name: string
  labelColor: LabelColor | null
  /** In canvas coordinates. */
  rect: WorkspaceSpaceRect
  /** What matters most among its agents: someone needs you, something failed, or work goes on. */
  state: WindowSignal | 'idle'
  /** Everyone who needs you first, then failures, then work, then the rest; each in reading order. */
  agents: SpaceCardWindow[]
  /** The windows that are not agents, in reading order. */
  windows: SpaceCardWindow[]
  /** Those of them whose last output may come down to a word: "exit 2". */
  terminals: SpaceCardWindow[]
  /** The same windows by kind, on every card in the same order. */
  counts: { kind: WorkspaceNodeKind; count: number }[]
  /** Its tasks; `toReview` of the open ones are finished by an agent and wait for your look. */
  tasks: { done: number; open: number; toReview: number }
}

const KIND_ORDER: readonly WorkspaceNodeKind[] = [
  'task',
  'terminal',
  'note',
  'document',
  'website',
  'image',
  'folder',
  'role',
  'plugin',
  'agent',
]

const SIGNAL_ORDER: readonly (WindowSignal | null)[] = ['waiting', 'failed', 'working', null]

const agentRank = ({ data }: SpaceCardWindow): number =>
  SIGNAL_ORDER.indexOf(resolveWindowSignal(data))

function countKinds(windows: readonly SpaceCardWindow[]): SpaceCard['counts'] {
  return KIND_ORDER.flatMap(kind => {
    const count = windows.filter(({ data }) => data.kind === kind).length
    return count > 0 ? [{ kind, count }] : []
  })
}

function countTasks(windows: readonly SpaceCardWindow[]): SpaceCard['tasks'] {
  const statuses = windows.flatMap(({ data }) => (data.task ? [data.task.status] : []))
  const done = statuses.filter(status => status === 'done').length
  const toReview = statuses.filter(status => status === 'ai_done').length
  return { done, open: statuses.length - done, toReview }
}

/** What a card writes beside the icon of a kind. */
interface CountWords {
  text: string
  /** Of these, how many wait for your look; a card writes them apart. */
  toReview: number
}

/** The kinds of which their number is not what matters. */
const COUNT_WORDS: Partial<Record<WorkspaceNodeKind, (tasks: SpaceCard['tasks']) => CountWords>> = {
  task: ({ done, open, toReview }) => ({ text: `${done}/${done + open}`, toReview }),
}

/** How many windows there are of a kind, or how far they have come. */
export function describeCount(
  { kind, count }: SpaceCard['counts'][number],
  tasks: SpaceCard['tasks'],
): CountWords {
  return COUNT_WORDS[kind]?.(tasks) ?? { text: String(count), toReview: 0 }
}

/** What agents signal and how many of them, in the order of the rows: "2 wait, 1 works". */
export function countSignals(
  agents: readonly SpaceCardWindow[],
): { signal: WindowSignal; count: number }[] {
  return SIGNAL_ORDER.flatMap(signal => {
    const count = agents.filter(({ data }) => resolveWindowSignal(data) === signal).length
    return signal !== null && count > 0 ? [{ signal, count }] : []
  })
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
      const ownedIds = collectSpaceNodeIds(space.id, [...spaces])
      const owned = nodes
        .filter(node => ownedIds.has(node.id) && !node.hidden)
        .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
      const agents: SpaceCardWindow[] = []
      const windows: SpaceCardWindow[] = []
      for (const node of owned) {
        const { id, data } = node
        const kin = resolveAgentPresentationProvider(data) ? agents : windows
        const title = windowTileTitle(nodes, node, words)
        kin.push({ id, data, title, dimmed: isFilteredOut(node) })
      }
      agents.sort((a, b) => agentRank(a) - agentRank(b))
      return {
        id: space.id,
        name: space.name,
        labelColor: space.labelColor,
        rect: framePreview?.get(space.id) ?? space.rect,
        state: (agents[0] && resolveWindowSignal(agents[0].data)) ?? 'idle',
        agents,
        windows,
        terminals: windows.filter(({ data }) => resolveWindowKindFamily(data) === 'shell'),
        counts: countKinds(windows),
        tasks: countTasks([...windows, ...agents]),
      }
    })
}
