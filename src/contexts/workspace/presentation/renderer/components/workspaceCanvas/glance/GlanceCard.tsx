import React, { useMemo, type JSX } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { getTaskPriorityLabel, getTaskStatusLabel } from '@app/renderer/i18n/labels'
import { resolveFileUriBreadcrumbs } from '@shared/utils/fileUriScope'
import type { FolderNodeData, TaskPriority, WorkspaceNodeKind } from '../../../types'
import { useDocumentPreview } from '../../../store/useDocumentPreviewStore'
import { useWebsiteWindowStore } from '../../../store/useWebsiteWindowStore'
import { resolvePresentedNodeKind } from '../../../utils/agentPresentation'
import { decodeUriPathname } from '../../DocumentNode.helpers'
import { NodeKindIcon } from '../../shared/NodeKindIcon'
import { AgentPicture } from '../agentPicture/AgentPicture'
import { usePluginNodeIntro } from '../nodeTypes.plugin'
import { windowCardNameIds } from '../view/farTiles'
import { GlanceCardFrame, GlanceProse, type GlanceCardProps } from './GlanceCardFrame'
import { readCodeLines, readGlanceLines, type GlanceLine } from './glanceText'
import { SessionElapsed } from './SessionElapsed'
import { SESSION_STATE_KEYS, SessionGlanceCard, SessionMark } from './SessionGlanceCard'
import { useTaskFacts, type TaskFacts } from './taskFacts'
import { hostOf, useWindowName } from './windowName'

function NoteCard(card: GlanceCardProps): JSX.Element {
  const lines = readGlanceLines(card.data.note?.text ?? '')
  // Without a title of its own its first line is its name, and is not said twice.
  const named = card.title.trim().length > 0
  return (
    <GlanceCardFrame card={card} title={useWindowName(card)}>
      <GlanceProse lines={named ? lines : lines.slice(1)} />
    </GlanceCardFrame>
  )
}

const PRIORITIES: readonly TaskPriority[] = ['low', 'medium', 'high', 'urgent']

/** How much a task matters, as one to four bars out of four. */
function PriorityBars({ priority }: { priority: TaskPriority }): JSX.Element {
  const { t } = useTranslation()
  return (
    <span
      className="glance-card__priority"
      data-priority={priority}
      role="img"
      aria-label={getTaskPriorityLabel(t, priority)}
    >
      {PRIORITIES.map((step, index) => (
        <i key={step} data-lit={index <= PRIORITIES.indexOf(priority) || undefined} />
      ))}
    </span>
  )
}

/** Who works on a task and how that goes: the agent's own picture, its state and since when. */
function TaskAgent({ agent }: { agent: NonNullable<TaskFacts['agent']> }): JSX.Element {
  const { t } = useTranslation()
  const { id, state, since } = agent
  return (
    <span className="glance-card__agent" data-state={state}>
      <AgentPicture agentId={id} state={state} />
      <SessionMark state={state} />
      <span className="cove-visually-hidden">{t(SESSION_STATE_KEYS[state])}</span>
      <SessionElapsed state={state} since={since} />
    </span>
  )
}

function TaskCard(card: GlanceCardProps): JSX.Element {
  const { t } = useTranslation()
  const { status, priority, tags, agent } = useTaskFacts(card.data, card.linkedAgent)
  const done = status === 'done'
  return (
    <GlanceCardFrame
      card={card}
      icon={<NodeKindIcon kind="task" taskStatus={status} />}
      done={done}
      status={
        <span className="glance-card__status" data-task-status={status}>
          <span id={windowCardNameIds(card.id).state} className="glance-card__status-label">
            {getTaskStatusLabel(t, status)}
          </span>
          {priority && !done ? <PriorityBars priority={priority} /> : null}
        </span>
      }
      foot={
        agent || tags.length > 0 ? (
          <>
            {agent ? <TaskAgent agent={agent} /> : null}
            {tags.map(tag => (
              <span key={tag}>{tag}</span>
            ))}
          </>
        ) : null
      }
    >
      <GlanceProse lines={readGlanceLines(card.data.task?.requirement ?? '')} />
    </GlanceCardFrame>
  )
}

/** Instructions as they are written, but what only a run fills in, like `{{input}}`, stays open. */
function readTemplate(template: string): GlanceLine[] {
  return readGlanceLines(template.replace(/\{\{[^{}]*\}\}/gu, '…'), { joinWrapped: true }).filter(
    ({ text }) => text !== '…',
  )
}

/** What the role is there for, then the instructions it gives to its agent. */
function RoleCard(card: GlanceCardProps): JSX.Element {
  const role = card.data.role
  return (
    <GlanceCardFrame card={card} title={useWindowName(card)}>
      <GlanceProse
        lines={[
          ...readGlanceLines(role?.roleDescription ?? ''),
          ...readTemplate(role?.promptTemplate ?? ''),
        ]}
      />
    </GlanceCardFrame>
  )
}

/** A source file as it begins, each line on a row of its own. */
function CodeLines({ lines }: { lines: readonly GlanceLine[] }): JSX.Element {
  return (
    <div className="glance-card__body">
      <div className="glance-card__code">
        {lines.map((line, index) => (
          // The text is replaced as a whole; its lines have no identity of their own.
          // eslint-disable-next-line react/no-array-index-key
          <p key={index}>{line.text}</p>
        ))}
      </div>
    </div>
  )
}

function DocumentCard(card: GlanceCardProps): JSX.Element {
  const { t } = useTranslation()
  const path = decodeUriPathname(card.data.document?.uri ?? '')
  const { start, lineCount, picture } = useDocumentPreview(card.id)
  const isPage = /\.(md|mdx|markdown|txt)$/i.test(path)
  const lines = useMemo(
    () => (isPage ? readGlanceLines(start, { joinWrapped: true }) : readCodeLines(start)),
    [isPage, start],
  )
  if (picture) {
    return (
      <GlanceCardFrame
        card={card}
        pictured
        window={
          picture.kind === 'video' ? (
            <video src={picture.url} preload="metadata" muted playsInline tabIndex={-1} />
          ) : (
            <img src={picture.url} alt="" draggable={false} />
          )
        }
      />
    )
  }
  if (isPage) {
    return (
      <GlanceCardFrame card={card}>
        <GlanceProse lines={lines} />
      </GlanceCardFrame>
    )
  }
  return (
    <GlanceCardFrame
      card={card}
      foot={lineCount > 0 ? <span>{t('glance.lines', { count: lineCount })}</span> : null}
    >
      {lines.length > 0 ? <CodeLines lines={lines} /> : null}
    </GlanceCardFrame>
  )
}

/** Where a folder lies, from the root its window opened with, or else on the disk. */
function parentOf({ uri, rootUri }: FolderNodeData): string {
  const above = resolveFileUriBreadcrumbs(rootUri, uri).slice(0, -1)
  return above.length > 0
    ? above.map(({ name }) => `${name}/`).join('')
    : decodeUriPathname(uri).replace(/[^/]+\/*$/u, '')
}

function FolderCard(card: GlanceCardProps): JSX.Element {
  const parent = card.data.folder ? parentOf(card.data.folder) : ''
  // A space without width lets a long path break after its slashes, and nowhere else.
  const text = parent.replace(/\/(?=.)/gu, '/\u200b')
  return (
    <GlanceCardFrame card={card}>
      <GlanceProse lines={text ? [{ kind: 'text', text }] : []} />
    </GlanceCardFrame>
  )
}

function WebsiteCard(card: GlanceCardProps): JSX.Element {
  const title = useWindowName(card)
  const favicon = useWebsiteWindowStore(state => state.runtimeByNodeId[card.id]?.faviconUrl)
  const snapshot = useWebsiteWindowStore(state => state.runtimeByNodeId[card.id]?.snapshotDataUrl)
  const host = hostOf(card.data.website?.url ?? '')
  return (
    <GlanceCardFrame
      card={card}
      title={title}
      icon={favicon ? <img src={favicon} alt="" draggable={false} /> : undefined}
      pictured
      window={
        snapshot ? (
          <img src={snapshot} alt="" draggable={false} />
        ) : (
          // Until the page has been seen, its place in the card stays.
          <NodeKindIcon kind="website" className="glance-card__unseen" />
        )
      }
    >
      {host && host !== title ? <p className="glance-card__host">{host}</p> : null}
    </GlanceCardFrame>
  )
}

function PluginCard(card: GlanceCardProps): JSX.Element {
  const title = useWindowName(card)
  const plugin = usePluginNodeIntro(card.data)
  return (
    <GlanceCardFrame
      card={card}
      title={title}
      foot={plugin && plugin.name !== title ? <span>{plugin.name}</span> : null}
    >
      <GlanceProse lines={readGlanceLines(plugin?.description ?? '')} />
    </GlanceCardFrame>
  )
}

/** A picture says the same at any size, so its window stays on screen in the frame of a card. */
function ImageCard(card: GlanceCardProps): JSX.Element {
  return <GlanceCardFrame card={card} bare />
}

/** Keyed by kind so a new window kind cannot be left without a card. */
const GLANCE_CARDS: Record<WorkspaceNodeKind, (card: GlanceCardProps) => JSX.Element> = {
  agent: SessionGlanceCard,
  terminal: SessionGlanceCard,
  note: NoteCard,
  task: TaskCard,
  role: RoleCard,
  document: DocumentCard,
  folder: FolderCard,
  website: WebsiteCard,
  image: ImageCard,
  plugin: PluginCard,
}

/**
 * A window too small to read, as a card of the same size whose text keeps its screen size. It
 * says who, in what state, and as much of what as fits.
 */
export const GlanceCard = React.memo(function GlanceCard(card: GlanceCardProps): JSX.Element {
  const Card = GLANCE_CARDS[resolvePresentedNodeKind(card.data)]
  return <Card {...card} />
})
