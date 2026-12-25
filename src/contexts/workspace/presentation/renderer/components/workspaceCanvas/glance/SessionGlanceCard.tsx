import { useEffect, useRef, useState, type JSX } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { PauseIcon, CheckIcon, CloseIcon } from '@app/renderer/components/ui/pixelIcons'
import type { TerminalNodeData } from '../../../types'
import { agentAttentionLabelKey } from '../../../utils/agentAttentionLabel'
import {
  resolveAgentPresentation,
  resolveAgentPresentationProvider,
} from '../../../utils/agentPresentation'
import { AgentPicture } from '../agentPicture/AgentPicture'
import { windowCardNameIds } from '../view/farTiles'
import { resolveSpaceSummaryStatus } from '../view/spaceSummary'
import { AgentGlanceBody } from './AgentGlanceBody'
import { CardNumber } from './CardNumber'
import { useSessionGlance, type GlanceRoom, type SessionGlance } from './agentGlance'
import { GlanceCardFrame, GlanceProse, type GlanceCardProps } from './GlanceCardFrame'
import { readGlanceLines } from './glanceText'
import { NewestLine, ScreenText } from './ScreenLines'
import { SessionElapsed } from './SessionElapsed'
import { canReplyInPlace } from './sessionReply'
import { SessionReplyField } from './SessionReplyField'

/** The tallest card holds about this many lines. */
const CARD_ROOM: GlanceRoom = { lines: 24, reply: true }
const TILE_ROOM: GlanceRoom = { lines: 0, reply: false }
/** A terminal keeps its one number, which needs its screen: that a command failed shows from afar. */
const TERMINAL_TILE_ROOM: GlanceRoom = { lines: 1, reply: false }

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

/** A state in one word, where nothing says what the agent waits for. */
export const SESSION_STATE_KEYS: Record<SessionGlance['state'], string> = {
  working: 'agentRuntime.working',
  waiting: 'agentRuntime.waiting',
  finished: 'agentAttention.finished',
  failed: 'agentRuntime.failed',
  idle: 'agentRuntime.standby',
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
        : t(SESSION_STATE_KEYS.working)
    case 'waiting':
      return t(agentAttentionLabelKey({ blockedReason: glance.need?.reason ?? undefined }))
    case 'finished':
    case 'failed':
      return t(SESSION_STATE_KEYS[glance.state])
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

/** Who the agent is, small: the model, and how much of its context is left once that is little. */
function AgentFoot({ glance }: { glance: SessionGlance }): JSX.Element | null {
  const { t } = useTranslation()
  const { model = null, tokens = null, contextLeft = null } = glance.facts ?? {}
  if (!model && !tokens && contextLeft === null) {
    return null
  }
  return (
    <>
      {model ? <span className="glance-card__model">{model}</span> : null}
      {contextLeft !== null ? (
        <span className="glance-card__meter" data-low={contextLeft <= 20 || undefined}>
          {t('glance.contextLeft', { percent: contextLeft })}
        </span>
      ) : tokens ? (
        <span className="glance-card__meter">{t('glance.tokens', { count: tokens })}</span>
      ) : null}
    </>
  )
}

function AgentCard({
  card,
  glance,
}: {
  card: GlanceCardProps
  glance: SessionGlance
}): JSX.Element {
  const { id, data, detailed } = card
  return (
    <GlanceCardFrame
      card={card}
      state={glance.state}
      lead
      window={<AgentPicture agentId={id} state={glance.state} underChip />}
      status={<SessionStatus id={id} data={data} glance={glance} />}
      foot={<AgentFoot glance={glance} />}
      reply={detailed ? <CardReply card={card} /> : null}
    >
      <AgentGlanceBody
        data={data}
        glance={glance}
        fallback={<NewestLine lines={glance.lines} isFullScreen={glance.isFullScreen} />}
      />
    </GlanceCardFrame>
  )
}

/** What a terminal prints is its picture, and what that came to is its one number. */
function TerminalCard({
  card,
  glance,
}: {
  card: GlanceCardProps
  glance: SessionGlance
}): JSX.Element {
  const { id, data, detailed } = card
  const { stat = null } = glance
  const lines = detailed ? glance.lines : []
  // Its window says the same (TerminalNodeNotices).
  const failure = data.sessionId ? null : data.lastError
  return (
    <GlanceCardFrame
      card={card}
      state={failure || stat?.tone === 'bad' ? 'failed' : glance.state}
      window={
        stat || lines.length > 0 ? (
          <>
            {stat ? (
              <span className="glance-card__stat" data-tone={stat.tone ?? undefined}>
                <CardNumber text={stat.text} />
              </span>
            ) : null}
            <ScreenText lines={lines} isFullScreen={glance.isFullScreen} />
          </>
        ) : null
      }
      told={stat !== null}
      status={
        <SessionStatus
          id={id}
          data={data}
          glance={failure ? { ...glance, state: 'failed' } : glance}
        />
      }
    >
      {failure ? <GlanceProse lines={readGlanceLines(failure)} /> : null}
    </GlanceCardFrame>
  )
}

/** A session: its state, then what it is doing, asks, or said last. */
export function SessionGlanceCard(card: GlanceCardProps): JSX.Element {
  const { isAgent } = resolveAgentPresentation(card.data)
  const tileRoom = isAgent ? TILE_ROOM : TERMINAL_TILE_ROOM
  const glance = useSessionGlance(card.id, card.data, card.detailed ? CARD_ROOM : tileRoom)
  const Card = isAgent ? AgentCard : TerminalCard
  return <Card card={card} glance={glance} />
}
