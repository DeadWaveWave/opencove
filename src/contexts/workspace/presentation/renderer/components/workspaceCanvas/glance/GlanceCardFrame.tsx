import type { CSSProperties, JSX, ReactNode } from 'react'
import { resolvePresentedNodeKind } from '../../../utils/agentPresentation'
import { NodeKindIcon } from '../../shared/NodeKindIcon'
import { windowCardNameIds, type FarTile } from '../view/farTiles'
import type { SessionGlance } from './agentGlance'
import { keepWordsWhole, longestWordCells, type GlanceLine } from './glanceText'

export interface GlanceCardProps extends FarTile {
  /** False on a tile, which keeps only the icon, the title and the status. */
  detailed: boolean
  /** The pointer is on the card, or it alone is selected: what it offers shows. */
  reached: boolean
}

/**
 * A name word by word. Each one knows the widest word up to it, so a small card can end the name
 * before the first that does not fit.
 */
function Name({ id, name }: { id: string; name: string }): JSX.Element {
  let widest = 0
  const words = name.split(/(?<=\s)/u).map(word => {
    widest = Math.max(widest, longestWordCells(word))
    return { text: keepWordsWhole(word), cells: widest }
  })
  return (
    <span
      id={id}
      className="workspace-far-tile__title"
      style={{ '--cells': words[0]?.cells ?? 0 } as CSSProperties}
    >
      {words.length === 1
        ? words[0]?.text
        : words.map(({ text, cells }, index) => (
            // eslint-disable-next-line react/no-array-index-key
            <span key={index} style={{ '--cells': cells } as CSSProperties}>
              {text}
            </span>
          ))}
    </span>
  )
}

/** The slab every card is drawn on, in the window's place; its face is laid out in screen px. */
export function GlanceCardFrame({
  card,
  state,
  title = card.title,
  icon,
  status,
  lead = false,
  lined = false,
  done = false,
  layout,
  picture,
  reply,
  children,
}: {
  card: GlanceCardProps
  state?: SessionGlance['state']
  title?: string
  icon?: ReactNode
  status?: ReactNode
  /**
   * An agent, which is what one looks for. Every other window recedes, and further out is only its
   * emblem.
   */
  lead?: boolean
  /** Its lines make a shape at any size. */
  lined?: boolean
  /** There is nothing left to do here. */
  done?: boolean
  /**
   * `bare`: the window draws itself and the card only frames it. `emblem`: there is nothing to show
   * but who it is, in the middle.
   */
  layout?: 'bare' | 'emblem'
  /** What the window looks like. It says the same at any size, so a tile keeps it. */
  picture?: ReactNode
  reply?: ReactNode
  children?: ReactNode
}): JSX.Element {
  const isEmblem = !picture && (layout === 'emblem' || (!lead && !card.detailed))
  return (
    <div
      className="workspace-far-tile"
      data-testid={`workspace-far-tile-${card.id}`}
      data-node-id={card.id}
      data-cove-kind={card.family}
      data-window-kind={resolvePresentedNodeKind(card.data)}
      data-quiet={!lead || undefined}
      data-cove-label-color={card.labelColor ?? undefined}
      data-selected={card.selected || undefined}
      data-dimmed={card.dimmed || undefined}
      data-glance-state={state}
      data-bare={layout === 'bare' || undefined}
      data-emblem={isEmblem || undefined}
      data-pictured={picture ? true : undefined}
      data-lined={(lined && card.detailed && !picture) || undefined}
      data-done={done || undefined}
      style={{
        transform: `translate(${card.x}px, ${card.y}px)`,
        width: card.width,
        height: card.height,
      }}
    >
      <div className="workspace-far-tile__face">
        <div className="glance-card">
          {layout === 'bare' ? null : (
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
              <Name id={windowCardNameIds(card.id).title} name={title} />
              {card.labelColor ? <span className="glance-card__label" /> : null}
              {status}
            </div>
          )}
          {picture ? <div className="glance-card__picture">{picture}</div> : null}
          {card.detailed ? children : null}
        </div>
        {reply}
      </div>
    </div>
  )
}

/**
 * Text at the card's own size, as many whole lines as fit. `small` takes its place in a card too
 * small to read it in.
 */
export function GlanceProse({
  lines,
  small,
}: {
  lines: readonly GlanceLine[]
  small?: ReactNode
}): JSX.Element | null {
  if (lines.length === 0) {
    return null
  }
  return (
    <div className="glance-card__body" data-outlined={small ? true : undefined}>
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
      {small}
    </div>
  )
}
