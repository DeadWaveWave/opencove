import { useEffect, useRef, useState, type JSX } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { PauseIcon, CheckIcon, CloseIcon } from '@app/renderer/components/ui/pixelIcons'
import type { TerminalNodeData } from '../../../types'
import { agentAttentionLabelKey } from '../../../utils/agentAttentionLabel'
import {
  resolveAgentPresentation,
  resolveAgentPresentationProvider,
} from '../../../utils/agentPresentation'
import { windowCardNameIds } from '../view/farTiles'
import { resolveSpaceSummaryStatus } from '../view/spaceSummary'
import { AgentGlanceBody } from './AgentGlanceBody'
import { useSessionGlance, type GlanceRoom, type SessionGlance } from './agentGlance'
import { GlanceCardFrame, GlanceProse, type GlanceCardProps } from './GlanceCardFrame'
import { readGlanceLines } from './glanceText'
import { ScreenLines } from './ScreenLines'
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

function SessionBody({
  data,
  isAgent,
  glance,
}: {
  data: TerminalNodeData
  isAgent: boolean
  glance: SessionGlance
}): JSX.Element {
  const screen = <ScreenLines lines={glance.lines} isFullScreen={glance.isFullScreen} />
  if (isAgent) {
    return <AgentGlanceBody data={data} glance={glance} fallback={screen} />
  }
  return glance.state === 'failed' && data.lastError ? (
    <GlanceProse lines={readGlanceLines(data.lastError)} />
  ) : (
    screen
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
  const { isAgent } = resolveAgentPresentation(data)
  return (
    <GlanceCardFrame
      card={card}
      state={glance.state}
      lead={isAgent}
      lined={!isAgent}
      status={<SessionStatus id={id} data={data} glance={glance} />}
      reply={detailed ? <CardReply card={card} /> : null}
    >
      <SessionBody data={data} isAgent={isAgent} glance={glance} />
    </GlanceCardFrame>
  )
}
