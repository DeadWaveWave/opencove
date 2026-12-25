import type { Node } from '@xyflow/react'
import type { TranslateFn } from '@app/renderer/i18n'
import { getTaskPriorityLabel, getTaskStatusLabel } from '@app/renderer/i18n/labels'
import type { TaskRuntimeStatus, TerminalNodeData, WorkspaceNodeKind } from '../../../../types'
import { resolveAgentPresentation } from '../../../../utils/agentPresentation'
import { findLinkedTaskTitleForAgent, resolveAgentName } from '../../../../utils/agentTitle'
import { resolveAgentTreatedProvider } from '../../../../utils/terminalAgentOverlay'
import { resolveWindowKindFamily, type WindowKindFamily } from '../../../../utils/windowKindFamily'
import { decodeUriPathname } from '../../../DocumentNode.helpers'
import { readGlanceLines } from '../../glance/glanceText'
import { resolveSpaceSummaryStatus } from '../../view/spaceSummary'

/**
 * What a collapsed card shows, derived only from data the canvas already holds: the node, its
 * runtime observation, the website window store and the document dirty signal. Nothing here
 * reads or polls new data; in particular an Agent card never reads the Agent's latest message
 * (a collapsed Agent is not polled for it).
 */

type AgentProvider = NonNullable<ReturnType<typeof resolveAgentTreatedProvider>>

/** The card's colour ramp: the window kind's family, or the two calls that override it. */
export type CardTone = WindowKindFamily | 'waiting' | 'failed'
/** The glyph cell: resting, lit outline, solid, dimmed, or a ring that asks for a look. */
export type CardSlot = 'rest' | 'glow' | 'on' | 'dim' | 'ring'
/**
 * Running motion, one 2.4 s loop each. `stream` plays only while the terminal prints output; the
 * card gates it on that activity, so it is named here as what a busy terminal shows.
 */
export type CardMotion = 'think' | 'sweep' | 'stream' | 'beat'
export type CardStatusState =
  | 'working'
  | 'waiting'
  | 'idle'
  | 'restoring'
  | 'running'
  | 'exited'
  | 'failed'
  | TaskRuntimeStatus
  | 'dirty'
  | 'loading'

export type CardGlyph =
  | { kind: 'node'; nodeKind: WorkspaceNodeKind; provider: AgentProvider | null; pluginId?: string }
  | { kind: 'task-status'; status: TaskRuntimeStatus }

export interface CardContent {
  tone: CardTone
  glyph: CardGlyph
  title: string
  /** The title is the body's first line because the node has no name of its own. */
  untitled: boolean
  secondLine: string | null
  status: { state: CardStatusState; label: string } | null
  /** Short facts after the status, in order: language, domain, size, run count, priority. */
  facts: string[]
  /** Website favicon; the letter stands in until (or unless) the icon loads. */
  favicon: { url: string | null; letter: string } | null
  slot: CardSlot
  motion: CardMotion | null
  mono: boolean
  /** Task done: the title is struck through. */
  done: boolean
  /** Task todo: the pile is quieter and lower. */
  quiet: boolean
  /** A task's pile is a little thinner than other cards', so its state glyph leads. */
  thinPile: boolean
  /** The motion plays only while the window's terminal prints (a running plain terminal). */
  outputGated: boolean
}

export interface CardWebsiteRuntime {
  title: string | null
  faviconUrl: string | null
  isLoading: boolean
}

export interface CardContentInput {
  id: string
  data: TerminalNodeData
  /** Canvas nodes, for the task an Agent is linked to. */
  nodes: readonly Node<TerminalNodeData>[]
  website: CardWebsiteRuntime | null
  documentDirty: boolean
  /** Settings "window kind colours": off makes every card neutral, as windows go. */
  kindColors: boolean
  t: TranslateFn
}

/** Texts are often Markdown; a card shows what the line says, not its markers. */
const firstLine = (text: string | null | undefined): string =>
  readGlanceLines(text ?? '')[0]?.text ?? ''

const baseName = (path: string): string => path.replace(/\/+$/, '').split('/').pop() ?? path

const directoryOf = (path: string): string => {
  const trimmed = path.replace(/\/+$/, '')
  const index = trimmed.lastIndexOf('/')
  return index > 0 ? trimmed.slice(0, index) : ''
}

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

const blank = (data: TerminalNodeData, tone: CardTone): CardContent => ({
  tone,
  glyph: { kind: 'node', nodeKind: data.kind, provider: null, pluginId: data.plugin?.pluginId },
  title: data.title,
  untitled: false,
  secondLine: null,
  status: null,
  facts: [],
  favicon: null,
  slot: 'rest',
  motion: null,
  mono: false,
  done: false,
  quiet: false,
  thinPile: false,
  outputGated: false,
})

export function resolveCardContent(input: CardContentInput): CardContent {
  const content = resolveKindContent(input)
  return input.kindColors || content.tone === 'waiting' || content.tone === 'failed'
    ? content
    : { ...content, tone: 'neutral' }
}

function resolveKindContent({
  id,
  data,
  nodes,
  website,
  documentDirty,
  t,
}: CardContentInput): CardContent {
  const family = resolveWindowKindFamily(data)
  const agent = resolveAgentPresentation(data)
  if (agent.isAgent) {
    const provider = resolveAgentTreatedProvider({ id, data, position: { x: 0, y: 0 } })
    const linkedTaskTitle = data.agent
      ? findLinkedTaskTitleForAgent([...nodes], id, data.agent.taskId ?? null)
      : null
    const title = provider
      ? resolveAgentName(data, provider, linkedTaskTitle, {
          newSession: t('terminalNode.newSessionTitle'),
          defaultModel: t('common.defaultModel'),
        })
      : data.title
    const summary = resolveSpaceSummaryStatus(data, t)
    const directory = data.agent?.executionDirectory ?? data.executionDirectory ?? null
    const base = {
      ...blank(data, family),
      glyph: { kind: 'node', nodeKind: 'agent', provider } as const,
      title,
      secondLine: linkedTaskTitle && linkedTaskTitle !== title ? linkedTaskTitle : directory,
    }
    const label = summary?.label ?? ''
    switch (summary?.state) {
      case 'running':
        return {
          ...base,
          status: { state: 'working', label },
          slot: 'glow',
          motion: 'think',
        }
      case 'waiting':
        return {
          ...base,
          tone: 'waiting',
          status: { state: 'waiting', label },
          slot: 'on',
          motion: 'beat',
        }
      case 'failed':
        return { ...base, tone: 'failed', status: { state: 'failed', label }, slot: 'on' }
      case 'restoring':
        return { ...base, status: { state: 'restoring', label } }
      default:
        return { ...base, status: summary ? { state: 'idle', label } : null }
    }
  }

  return KIND_CARDS[data.kind]({ data, family, website, documentDirty, t })
}

interface KindCardContext {
  data: TerminalNodeData
  family: WindowKindFamily
  website: CardWebsiteRuntime | null
  documentDirty: boolean
  t: TranslateFn
}

/**
 * Each window kind's card, keyed by kind so a new kind cannot be left out (Variants and
 * registries). Agents, and terminals running an agent, are drawn by the agent branch first.
 */
const KIND_CARDS: Record<WorkspaceNodeKind, (context: KindCardContext) => CardContent> = {
  agent: ({ data, family }) => blank(data, family),
  terminal: ({ data, family, t }) => {
    const summary = resolveSpaceSummaryStatus(data, t)
    const base = {
      ...blank(data, family),
      mono: true,
      secondLine: data.executionDirectory ?? null,
    }
    if (summary?.state === 'connected') {
      return {
        ...base,
        status: { state: 'running', label: summary.label },
        slot: 'glow',
        motion: 'stream',
        outputGated: true,
      }
    }
    if (summary?.state === 'exited') {
      const code = data.exitCode
      const failed = data.status === 'failed' || (code !== null && code !== 0)
      return {
        ...base,
        tone: failed ? 'failed' : family,
        status: {
          state: failed ? 'failed' : 'exited',
          label:
            code === null ? summary.label : t('canvasCollapse.card.exitCode', { code: `${code}` }),
        },
        slot: failed ? 'on' : 'rest',
      }
    }
    return {
      ...base,
      status: summary ? { state: 'restoring', label: summary.label } : null,
    }
  },
  task: ({ data, family, t }) => {
    const status = data.task?.status ?? 'todo'
    const priority = data.task?.priority
    return {
      ...blank(data, family),
      glyph: { kind: 'task-status', status },
      secondLine: firstLine(data.task?.requirement) || null,
      status: {
        state: status,
        label:
          status === 'ai_done'
            ? t('canvasCollapse.card.aiDoneReview')
            : getTaskStatusLabel(t, status),
      },
      facts:
        priority === 'high' || priority === 'urgent'
          ? [
              t('canvasCollapse.card.priority', {
                priority: getTaskPriorityLabel(t, priority),
              }),
            ]
          : [],
      slot:
        status === 'done'
          ? 'on'
          : status === 'ai_done'
            ? 'ring'
            : status === 'doing'
              ? 'glow'
              : 'dim',
      motion: status === 'doing' ? 'sweep' : null,
      done: status === 'done',
      quiet: status === 'todo',
      thinPile: true,
    }
  },
  note: ({ data, family, t }) => {
    const text = data.note?.text ?? ''
    const named = data.title.trim().length > 0
    return {
      ...blank(data, family),
      title: named ? data.title : firstLine(text),
      untitled: !named,
      secondLine: named ? firstLine(text) || null : null,
      facts: named ? [] : [t('canvasCollapse.card.untitled')],
    }
  },
  document: ({ data, family, documentDirty, t }) => {
    const path = decodeUriPathname(data.document?.uri ?? '')
    const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toUpperCase() ?? null
    return {
      ...blank(data, family),
      title: data.title || baseName(path),
      secondLine: directoryOf(path) || null,
      status: documentDirty ? { state: 'dirty', label: t('canvasCollapse.card.unsaved') } : null,
      facts: !documentDirty && extension ? [extension] : [],
      slot: documentDirty ? 'ring' : 'rest',
    }
  },
  website: ({ data, family, website, t }) => {
    const url = data.website?.url ?? ''
    const domain = domainOf(url)
    const loading = website?.isLoading === true
    return {
      ...blank(data, family),
      title: website?.title || data.title || domain,
      secondLine: url || null,
      status: loading ? { state: 'loading', label: t('canvasCollapse.card.loading') } : null,
      facts: loading ? [] : [domain],
      favicon: loading
        ? null
        : { url: website?.faviconUrl ?? null, letter: (domain[0] ?? '?').toUpperCase() },
      slot: loading ? 'glow' : 'rest',
      motion: loading ? 'stream' : null,
    }
  },
  image: ({ data, family }) => {
    const image = data.image
    const format = image?.mimeType.split('/')[1]?.toUpperCase() ?? null
    return {
      ...blank(data, family),
      title: data.title || image?.fileName || '',
      secondLine: format,
      facts:
        image?.naturalWidth && image.naturalHeight
          ? [`${image.naturalWidth}×${image.naturalHeight}`]
          : [],
    }
  },
  folder: ({ data, family }) => {
    const path = decodeUriPathname(data.folder?.uri ?? '')
    return {
      ...blank(data, family),
      title: data.title || baseName(path),
      secondLine: path || null,
    }
  },
  role: ({ data, family, t }) => {
    const role = data.role
    const runs = role?.runHistory.length ?? 0
    return {
      ...blank(data, family),
      title: role?.roleName || data.title,
      secondLine: firstLine(role?.roleDescription) || null,
      facts: runs > 0 ? [t('canvasCollapse.card.roleRuns', { count: runs })] : [],
    }
  },
  plugin: ({ data, family }) => blank(data, family),
}
