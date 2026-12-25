import { useEffect, useRef, useState, type JSX } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { PauseIcon, CheckIcon, CloseIcon } from '@app/renderer/components/ui/pixelIcons'
import type { TerminalNodeData } from '../../../types'
import { agentAttentionLabelKey } from '../../../utils/agentAttentionLabel'
import { resolveAgentPresentationProvider } from '../../../utils/agentPresentation'
import { SHORTENED_PATH } from '../../terminalNode/terminalScreenText'
import { windowCardNameIds } from '../view/farTiles'
import { resolveSpaceSummaryStatus } from '../view/spaceSummary'
import { useSessionGlance, type GlanceRoom, type SessionGlance } from './agentGlance'
import { GlanceCardFrame, GlanceProse, type GlanceCardProps } from './GlanceCardFrame'
import { keepWordsWhole, readGlanceLines } from './glanceText'
import { SessionElapsed } from './SessionElapsed'
import { canReplyInPlace } from './sessionReply'
import { SessionReplyField } from './SessionReplyField'

/** The tallest card holds about this many lines. */
const CARD_ROOM: GlanceRoom = { lines: 24, reply: true }
const TILE_ROOM: GlanceRoom = { lines: 0, reply: false }

export function SessionMark({ state }: { state: SessionGlance['state'] }): JSX.Element | null {
  switch (state) {
    case 'working':
      return (
        <span className="glance-card__working" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      )
    case 'waiting':
      return <PauseIcon size={12} />
    case 'finished':
      return <CheckIcon size={12} />
    case 'failed':
      return <CloseIcon size={12} />
    default:
      return null
  }
}

export function useSessionStatusLabel(
  data: TerminalNodeData,
  glance: SessionGlance,
): string | null {
  const { t } = useTranslation()
  switch (glance.state) {
    case 'working':
      // Without an agent, a running shell is only a shell.
      return !glance.since && !resolveAgentPresentationProvider(data)
        ? null
        : t('agentRuntime.working')
    case 'waiting':
      return t(agentAttentionLabelKey({ blockedReason: glance.need?.reason ?? undefined }))
    case 'finished':
      return t('agentAttention.finished')
    case 'failed':
      return t('agentRuntime.failed')
    default: {
      // A shell at its prompt has nothing to report.
      const summary = resolveSpaceSummaryStatus(data, t)
      return summary?.state === 'connected' ? null : (summary?.label ?? null)
    }
  }
}

function SessionStatus({
  id,
  data,
  glance,
}: {
  id: string
  data: TerminalNodeData
  glance: SessionGlance
}): JSX.Element | null {
  const label = useSessionStatusLabel(data, glance)
  if (!label && glance.state === 'idle') {
    return null
  }
  return (
    <span className="glance-card__status" data-testid="glance-card-status">
      <SessionMark state={glance.state} />
      <span className="glance-card__status-text">
        {label ? (
          <span id={windowCardNameIds(id).state} className="glance-card__status-label">
            {label}
          </span>
        ) : null}
        <SessionElapsed state={glance.state} since={glance.since} />
      </span>
    </span>
  )
}

/** A file's name tells one line from the next: what stands before it is cut first. */
function ScreenLine({ line }: { line: string }): JSX.Element {
  const text = keepWordsWhole(line)
  const path = text.lastIndexOf(SHORTENED_PATH)
  if (path < 0) {
    return <div>{text}</div>
  }
  const name = path + SHORTENED_PATH.length
  return (
    <div className="glance-card__file-line">
      <span>{text.slice(0, name)}</span>
      <span>{text.slice(name)}</span>
    </div>
  )
}

/**
 * The end of the screen, newest at the bottom; what does not fit is older. A full-screen program
 * instead shows its top.
 */
function ScreenLines({
  lines,
  isFullScreen,
}: Pick<SessionGlance, 'lines' | 'isFullScreen'>): JSX.Element | null {
  if (lines.length === 0) {
    return null
  }
  return (
    <div className="glance-card__body">
      <div className="glance-card__screen" data-full-screen={isFullScreen || undefined}>
        {(isFullScreen ? lines : lines.toReversed()).map((line, index) => (
          // Lines scroll: the same place shows the next text.
          // eslint-disable-next-line react/no-array-index-key
          <ScreenLine key={index} line={line} />
        ))}
      </div>
    </div>
  )
}

/** The question, or the command an agent wants to run with what it says about it, and the choices. */
function SessionNeed({
  text,
  need,
}: {
  text: string
  need: NonNullable<SessionGlance['need']>
}): JSX.Element {
  const [first = '', ...rest] = text.split('\n')
  const asksToRun = need.reason === 'permission'
  const question = asksToRun ? rest.join(' ') : text
  return (
    <div className="glance-card__body">
      <div className="glance-card__need">
        {asksToRun ? (
          <div className="glance-card__command">
            <code>{keepWordsWhole(first)}</code>
          </div>
        ) : null}
        {question ? <p>{keepWordsWhole(question)}</p> : null}
        {need.options.map((option, index) => (
          <div key={option} className="glance-card__option">
            <span>{index + 1}</span>
            {option}
          </div>
        ))}
      </div>
    </div>
  )
}

function SessionBody({
  data,
  glance,
}: {
  data: TerminalNodeData
  glance: SessionGlance
}): JSX.Element {
  if (glance.state === 'waiting' && glance.need?.text) {
    return <SessionNeed text={glance.need.text} need={glance.need} />
  }
  const prose = glance.state === 'failed' ? data.lastError : glance.reply
  return prose ? (
    <GlanceProse lines={readGlanceLines(prose)} />
  ) : (
    <ScreenLines lines={glance.lines} isFullScreen={glance.isFullScreen} />
  )
}

/** Shown while you reach for the card, and for as long as you type. */
function CardReply({ card }: { card: GlanceCardProps }): JSX.Element | null {
  const [focused, setFocused] = useState(false)
  const boxRef = useRef<HTMLDivElement | null>(null)
  // No blur is sent when the field itself goes away, as it does once its agent waits.
  useEffect(() => {
    if (focused && !boxRef.current?.contains(document.activeElement)) {
      setFocused(false)
    }
  }, [card, focused])
  if (!canReplyInPlace(card.data) || !(card.reached || focused)) {
    return null
  }
  return (
    <div
      ref={boxRef}
      className="glance-card__reply"
      onFocus={() => setFocused(true)}
      // Neither the step to its button nor another app in front takes the field away.
      onBlur={event =>
        setFocused(event.currentTarget.contains(event.relatedTarget ?? document.activeElement))
      }
    >
      <SessionReplyField targets={[{ nodeId: card.id, title: card.title, data: card.data }]} />
    </div>
  )
}

/** An agent, or a terminal: its state, then what it is doing, asks, or said last. */
export function SessionGlanceCard(card: GlanceCardProps): JSX.Element {
  const { id, data, detailed } = card
  const glance = useSessionGlance(id, data, detailed ? CARD_ROOM : TILE_ROOM)
  return (
    <GlanceCardFrame
      card={card}
      state={glance.state}
      status={<SessionStatus id={id} data={data} glance={glance} />}
      reply={detailed ? <CardReply card={card} /> : null}
    >
      <SessionBody data={data} glance={glance} />
    </GlanceCardFrame>
  )
}
