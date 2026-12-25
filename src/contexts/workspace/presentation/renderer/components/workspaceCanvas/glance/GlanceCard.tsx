import React, { type JSX } from 'react'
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
import { readCodeLines, readGlanceLines } from './glanceText'
import { SessionGlanceCard } from './SessionGlanceCard'

function GlancePath({ path }: { path: string }): JSX.Element | null {
  return path ? (
    <div className="glance-card__path">
      <bdi>{path}</bdi>
    </div>
  ) : null
}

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
  const directory = path.slice(0, path.lastIndexOf('/'))
  const { start, picture } = useDocumentPreview(card.id)
  if (picture) {
    return (
      <GlanceCardFrame card={card}>
        <div className="glance-card__picture" data-fit="whole">
          {picture.kind === 'video' ? (
            <video src={picture.url} preload="metadata" muted playsInline tabIndex={-1} />
          ) : (
            <img src={picture.url} alt="" draggable={false} />
          )}
        </div>
      </GlanceCardFrame>
    )
  }
  const lines = /\.(md|mdx|markdown|txt)$/i.test(path)
    ? readGlanceLines(start, { joinWrapped: true })
    : readCodeLines(start)
  return (
    <GlanceCardFrame card={card}>
      <GlancePath path={directory} />
      <GlanceProse lines={lines} />
    </GlanceCardFrame>
  )
}

function FolderCard(card: GlanceCardProps): JSX.Element {
  return (
    <GlanceCardFrame card={card}>
      <GlancePath path={decodeUriPathname(card.data.folder?.uri ?? '')} />
    </GlanceCardFrame>
  )
}

function WebsiteCard(card: GlanceCardProps): JSX.Element {
  const title = useWebsiteWindowStore(state => state.runtimeByNodeId[card.id]?.title)
  const favicon = useWebsiteWindowStore(state => state.runtimeByNodeId[card.id]?.faviconUrl)
  const snapshot = useWebsiteWindowStore(state => state.runtimeByNodeId[card.id]?.snapshotDataUrl)
  return (
    <GlanceCardFrame
      card={card}
      title={title || card.title || card.data.website?.url}
      icon={favicon ? <img src={favicon} alt="" draggable={false} /> : undefined}
    >
      {snapshot ? (
        <div className="glance-card__picture">
          <img src={snapshot} alt="" draggable={false} />
        </div>
      ) : (
        <GlancePath path={(card.data.website?.url ?? '').replace(/^https?:\/\//, '')} />
      )}
    </GlanceCardFrame>
  )
}

function PluginCard(card: GlanceCardProps): JSX.Element {
  return <GlanceCardFrame card={card} title={usePluginNodeTitle(card.id, card.data)} />
}

/** A picture says the same at any size, so its window stays on screen. */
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
