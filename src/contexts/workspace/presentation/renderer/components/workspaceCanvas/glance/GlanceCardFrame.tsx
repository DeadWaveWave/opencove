import type { CSSProperties, JSX, ReactNode } from 'react'
import { NodeKindIcon } from '../../shared/NodeKindIcon'
import { windowCardNameIds, type FarTile } from '../view/farTiles'
import type { SessionGlance } from './agentGlance'
import { keepWordsWhole, type GlanceLine } from './glanceText'

export interface GlanceCardProps extends FarTile {
  /** False on a tile, which keeps only the icon, the title and the status. */
  detailed: boolean
  /** The pointer is on the card, or it alone is selected: what it offers shows. */
  reached: boolean
}

/** The slab every card is drawn on, in the window's place; its face is laid out in screen px. */
export function GlanceCardFrame({
  card,
  state,
  title = card.title,
  icon,
  status,
  bare = false,
  reply,
  children,
}: {
  card: GlanceCardProps
  state?: SessionGlance['state']
  title?: string
  icon?: ReactNode
  status?: ReactNode
  /** The window draws itself; the card only frames it. */
  bare?: boolean
  reply?: ReactNode
  children?: ReactNode
}): JSX.Element {
  return (
    <div
      className="workspace-far-tile"
      data-testid={`workspace-far-tile-${card.id}`}
      data-node-id={card.id}
      data-cove-kind={card.family}
      data-cove-label-color={card.labelColor ?? undefined}
      data-selected={card.selected || undefined}
      data-dimmed={card.dimmed || undefined}
      data-glance-state={state}
      data-bare={bare || undefined}
      style={{
        transform: `translate(${card.x}px, ${card.y}px)`,
        width: card.width,
        height: card.height,
      }}
    >
      <div className="workspace-far-tile__face">
        <div className="glance-card">
          {bare ? null : (
            <div className="glance-card__head">
              <span className="workspace-far-tile__icon">
                {icon ?? (
                  <NodeKindIcon
                    kind={card.provider ? 'agent' : card.data.kind}
                    provider={card.provider}
                    pluginId={card.data.plugin?.pluginId}
                  />
                )}
              </span>
              <span id={windowCardNameIds(card.id).title} className="workspace-far-tile__title">
                {keepWordsWhole(title)}
              </span>
              {card.labelColor ? <span className="glance-card__label" /> : null}
              {status}
            </div>
          )}
          {card.detailed ? children : null}
        </div>
        {reply}
      </div>
    </div>
  )
}

/** Text at the card's own size, as many whole lines as fit. */
export function GlanceProse({ lines }: { lines: readonly GlanceLine[] }): JSX.Element | null {
  if (lines.length === 0) {
    return null
  }
  return (
    <div className="glance-card__body">
      <div
        className="glance-card__prose"
        style={
          {
            '--glance-headings': lines.slice(1).filter(line => line.kind === 'heading').length,
          } as CSSProperties
        }
      >
        {lines.map((line, index) => (
          // The text is replaced as a whole; its lines have no identity of their own.
          // eslint-disable-next-line react/no-array-index-key
          <p key={index} data-line={line.kind === 'text' ? undefined : line.kind}>
            {line.text}
          </p>
        ))}
      </div>
    </div>
  )
}
