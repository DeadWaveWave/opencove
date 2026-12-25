import React, { useMemo, type CSSProperties, type JSX } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { getTaskStatusLabel } from '@app/renderer/i18n/labels'
import type { WorkspaceNodeKind } from '../../../types'
import { useDocumentPreview } from '../../../store/useDocumentPreviewStore'
import { useWebsiteWindowStore } from '../../../store/useWebsiteWindowStore'
import { resolvePresentedNodeKind } from '../../../utils/agentPresentation'
import { decodeUriPathname } from '../../DocumentNode.helpers'
import { NodeKindIcon } from '../../shared/NodeKindIcon'
import { usePluginNodeTitle } from '../nodeTypes.plugin'
import { windowCardNameIds } from '../view/farTiles'
import { GlanceCardFrame, GlanceProse, type GlanceCardProps } from './GlanceCardFrame'
import { longestWordCells, readCodeLines, readGlanceLines } from './glanceText'
import { PageOutline } from './ScreenLines'
import { SessionGlanceCard } from './SessionGlanceCard'

function NoteCard(card: GlanceCardProps): JSX.Element {
  const lines = readGlanceLines(card.data.note?.text ?? '')
  const named = card.title.trim().length > 0
  return (
    <GlanceCardFrame card={card} title={named ? card.title : (lines[0]?.text ?? '')}>
      <GlanceProse lines={named ? lines : lines.slice(1)} />
    </GlanceCardFrame>
  )
}

function TaskCard(card: GlanceCardProps): JSX.Element {
  const { t } = useTranslation()
  const status = card.data.task?.status ?? 'todo'
  return (
    <GlanceCardFrame
      card={card}
      icon={<NodeKindIcon kind="task" taskStatus={status} />}
      done={status === 'done'}
      status={
        <span className="glance-card__status" data-task-status={status}>
          <span className="glance-card__status-text">
            <span id={windowCardNameIds(card.id).state} className="glance-card__status-label">
              {getTaskStatusLabel(t, status)}
            </span>
          </span>
        </span>
      }
    >
      <GlanceProse lines={readGlanceLines(card.data.task?.requirement ?? '')} />
    </GlanceCardFrame>
  )
}

function RoleCard(card: GlanceCardProps): JSX.Element {
  const role = card.data.role
  return (
    <GlanceCardFrame card={card} title={role?.roleName || card.title}>
      <GlanceProse lines={readGlanceLines(role?.roleDescription ?? '')} />
    </GlanceCardFrame>
  )
}

function DocumentCard(card: GlanceCardProps): JSX.Element {
  const path = decodeUriPathname(card.data.document?.uri ?? '')
  const { start, picture } = useDocumentPreview(card.id)
  const isPage = /\.(md|mdx|markdown|txt)$/i.test(path)
  const lines = useMemo(
    () => (isPage ? readGlanceLines(start, { joinWrapped: true }) : readCodeLines(start)),
    [isPage, start],
  )
  if (picture) {
    return (
      <GlanceCardFrame
        card={card}
        picture={
          picture.kind === 'video' ? (
            <video src={picture.url} preload="metadata" muted playsInline tabIndex={-1} />
          ) : (
            <img src={picture.url} alt="" draggable={false} />
          )
        }
      />
    )
  }
  // Nobody reads the first lines of a source file, but everyone knows its shape.
  return (
    <GlanceCardFrame card={card} lined>
      {lines.length === 0 ? null : isPage ? (
        <GlanceProse lines={lines} small={<PageOutline lines={lines} />} />
      ) : (
        <div className="glance-card__body">
          <PageOutline lines={lines} />
        </div>
      )}
    </GlanceCardFrame>
  )
}

function FolderCard(card: GlanceCardProps): JSX.Element {
  return <GlanceCardFrame card={card} layout="emblem" />
}

/** Where a page lives, without how it is reached or which part of the site it is. */
function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url.trim()
  }
}

function WebsiteCard(card: GlanceCardProps): JSX.Element {
  const pageTitle = useWebsiteWindowStore(state => state.runtimeByNodeId[card.id]?.title)
  const favicon = useWebsiteWindowStore(state => state.runtimeByNodeId[card.id]?.faviconUrl)
  const snapshot = useWebsiteWindowStore(state => state.runtimeByNodeId[card.id]?.snapshotDataUrl)
  const host = hostOf(card.data.website?.url ?? '')
  const title = pageTitle || card.title || host
  return (
    <GlanceCardFrame
      card={card}
      title={title}
      icon={favicon ? <img src={favicon} alt="" draggable={false} /> : undefined}
      layout="emblem"
      picture={snapshot ? <img src={snapshot} alt="" draggable={false} /> : undefined}
    >
      {!snapshot && host && host !== title ? (
        <div
          className="glance-card__host"
          style={{ '--cells': longestWordCells(host) } as CSSProperties}
        >
          {host}
        </div>
      ) : null}
    </GlanceCardFrame>
  )
}

function PluginCard(card: GlanceCardProps): JSX.Element {
  return (
    <GlanceCardFrame card={card} title={usePluginNodeTitle(card.id, card.data)} layout="emblem" />
  )
}

/** A picture says the same at any size, so its window stays on screen. */
function ImageCard(card: GlanceCardProps): JSX.Element {
  return <GlanceCardFrame card={card} layout="bare" />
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
