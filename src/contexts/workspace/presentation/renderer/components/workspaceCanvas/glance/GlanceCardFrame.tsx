import { Fragment, type JSX, type ReactNode } from 'react'
import { resolvePresentedNodeKind } from '../../../utils/agentPresentation'
import { NodeKindIcon } from '../../shared/NodeKindIcon'
import { windowCardNameIds, type FarTile } from '../view/farTiles'
import type { SessionGlance } from './agentGlance'
import { keepWordsWhole, splitAtSeams, type GlanceLine } from './glanceText'

export interface GlanceCardProps extends FarTile {
  /** False on a tile, which keeps only the icon, the title and the status. */
  detailed: boolean
  /** The pointer is on the card, or it alone is selected: what it offers shows. */
  reached: boolean
}

/** A name breaks between its words, and a name of one word at its seams. */
function Name({ id, name }: { id: string; name: string }): JSX.Element {
  return (
    <span id={id} className="workspace-far-tile__title">
      {/\s/u.test(name)
        ? keepWordsWhole(name)
        : splitAtSeams(name).map((part, index) => (
            // eslint-disable-next-line react/no-array-index-key
            <Fragment key={index}>
              {index > 0 ? <wbr /> : null}
              {part}
            </Fragment>
          ))}
    </span>
  )
}

/**
 * A window as a card: a picture of what is in it, its name, what it needs or does, and the small
 * print, always in this order. The style sheets let the parts go one by one as the card gets
 * smaller; the name goes last.
 */
export function GlanceCardFrame({
  card,
  state,
  title = card.title,
  icon,
  status,
  trail,
  window: picture,
  pictured = false,
  lead = false,
  told = false,
  bare = false,
  done = false,
  foot,
  reply,
  children,
}: {
  card: GlanceCardProps
  state?: SessionGlance['state']
  title?: string
  icon?: ReactNode
  status?: ReactNode
  /** What stands at the right end of the name. */
  trail?: ReactNode
  /** What the window shows. A card without it is all text. */
  window?: ReactNode
  /** The picture is an image of the content itself, and worth most of the card. */
  pictured?: boolean
  /** An agent, which is what one looks for. */
  lead?: boolean
  /** Its number says the state, and louder: only a screen reader needs the word. */
  told?: boolean
  /** The window draws itself and the card only frames it. */
  bare?: boolean
  /** There is nothing left to do here. */
  done?: boolean
  foot?: ReactNode
  reply?: ReactNode
  children?: ReactNode
}): JSX.Element {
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
      data-reached={card.reached || undefined}
      data-glance-state={state}
      data-windowed={picture ? true : undefined}
      data-pictured={pictured || undefined}
      data-told={told || undefined}
      data-bare={bare || undefined}
      data-done={done || undefined}
      style={{
        transform: `translate(${card.x}px, ${card.y}px)`,
        width: card.width,
        height: card.height,
      }}
    >
      <div className="workspace-far-tile__face">
        <div className="glance-card">
          {picture ? <div className="glance-card__window">{picture}</div> : null}
          <div className="glance-card__plate">
            <div className="glance-card__name">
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
              {trail}
              {card.labelColor ? <span className="glance-card__label" /> : null}
            </div>
            {status}
            {card.detailed ? children : null}
            {card.detailed && foot ? <div className="glance-card__foot">{foot}</div> : null}
          </div>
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
  const plain = lines.every(({ kind }) => kind === 'text' || kind === 'item')
  return (
    <div className="glance-card__body">
      <div className="glance-card__prose" data-plain={plain || undefined}>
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
