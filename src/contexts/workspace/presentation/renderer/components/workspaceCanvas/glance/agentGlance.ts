import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { useIsAgentUnanswered } from '@app/renderer/appStatePort/agentAttentionPort'
import { getPtyEventHub } from '@app/renderer/shell/utils/ptyEventHub'
import type { AgentRunSnapshot } from '@shared/contracts/dto/agentRunState'
import type { TerminalNodeData } from '../../../types'
import { resolveAgentPresentation } from '../../../utils/agentPresentation'
import { resolveWindowSignal } from '../../../utils/windowSignal'
import {
  readTerminalScreenDigest,
  subscribeTerminalScreenDigest,
  type TerminalScreenDigest,
} from '../../terminalNode/terminalScreenDigest'
import { followAgentActivity, readAgentActivity, type AgentActivity } from './agentActivity'
import { requestAgentReply, useAgentReplyStore } from './sessionGlanceStore'

/**
 * What an agent or terminal is doing, in the few words a card has room for. It is read from the
 * live session and never written to a node or the document.
 */
export interface SessionGlance {
  /** `finished` until you went to the agent. A plain terminal is `idle`: nobody reports its commands. */
  state: 'working' | 'waiting' | 'finished' | 'failed' | 'idle'
  /** When this state began, in epoch milliseconds; null when nobody saw it begin. */
  since: number | null
  /** What the agent waits for. The question and its options, when the provider reported them. */
  need: {
    reason: 'permission' | 'question' | 'plan' | null
    text: string | null
    options: readonly string[]
  } | null
  /** The last reply of the turn that ended, as short plain paragraphs. */
  reply: string | null
  /** The last lines on its screen that mean something, oldest first. */
  lines: readonly string[]
  /** `lines` are the first rows of a full-screen program: they start at the top, none is the newest. */
  isFullScreen: boolean
  /** The same screen as what the agent plans, does and says; null for a plain terminal. */
  activity: AgentActivity | null
}

/** How much a card can show; what it does not ask for is not read. */
export interface GlanceRoom {
  lines: number
  reply: boolean
}

const NOTHING: readonly string[] = []

/** The latest decision about an agent's run, from the session it is in now. */
function useAgentRunSnapshot(sessionId: string, enabled: boolean): AgentRunSnapshot | null {
  const subscribe = useCallback(
    (listener: () => void) =>
      enabled && sessionId ? getPtyEventHub().onSessionState(sessionId, listener) : () => undefined,
    [enabled, sessionId],
  )
  return useSyncExternalStore(subscribe, () =>
    enabled && sessionId
      ? (getPtyEventHub().getLatestSessionState(sessionId)?.agentRunState ?? null)
      : null,
  )
}

function useScreenDigest(
  nodeId: string,
  isAgent: boolean,
  enabled: boolean,
): TerminalScreenDigest | null {
  const subscribe = useCallback(
    (listener: () => void) =>
      enabled ? subscribeTerminalScreenDigest(nodeId, isAgent, listener) : () => undefined,
    [enabled, isAgent, nodeId],
  )
  const digest = useSyncExternalStore(subscribe, () => readTerminalScreenDigest(nodeId))
  return enabled ? digest : null
}

interface ActivityReading {
  sessionId: string
  digest: TerminalScreenDigest
  activity: AgentActivity
}

/** Transient: what each agent did last, also once it has scrolled off its screen. */
const activityReadings = new Map<string, ActivityReading>()

/** Two screens that share one of the older one's last lines have nothing between them. */
const OVERLAP_LINES = 4

function readActivity(
  nodeId: string,
  sessionId: string,
  digest: TerminalScreenDigest,
): AgentActivity {
  const last = activityReadings.get(nodeId)
  const previous = last?.sessionId === sessionId ? last : null
  if (previous?.digest === digest) {
    return previous.activity
  }
  const activity = followAgentActivity(
    previous?.activity ?? null,
    readAgentActivity(digest),
    previous?.digest.lines.slice(-OVERLAP_LINES).some(line => digest.lines.includes(line)) ?? false,
  )
  activityReadings.set(nodeId, { sessionId, digest, activity })
  return activity
}

/** The newest lines, or the first ones of a full-screen program, without their shared indent. */
export function pickGlanceLines(
  { lines, isFullScreen }: Pick<TerminalScreenDigest, 'lines' | 'isFullScreen'>,
  count: number,
): readonly string[] {
  if (count <= 0 || lines.length === 0) {
    return NOTHING
  }
  const picked = isFullScreen ? lines.slice(0, count) : lines.slice(-count)
  const indent = Math.min(...picked.map(line => line.length - line.trimStart().length))
  return indent > 0 ? picked.map(line => line.slice(indent)) : picked
}

/** When the state on the card began, only where the run itself says so. */
export function resolveGlanceSince(
  state: SessionGlance['state'],
  run: AgentRunSnapshot | null,
  endedAt: string | null,
): number | null {
  switch (state) {
    case 'working':
      return run?.state === 'working' ? (run.turn?.startedAt ?? null) : null
    case 'waiting':
      return run?.state === 'waiting' ? run.lastTransitionAt : null
    case 'failed': {
      const failedAt = endedAt ? Date.parse(endedAt) : Number.NaN
      return Number.isFinite(failedAt) ? failedAt : null
    }
    default:
      return run?.lastEndedTurn?.endedAt ?? null
  }
}

/** When the running turn of a session began; null between turns. */
export function useWorkingSince(sessionId: string): number | null {
  return resolveGlanceSince('working', useAgentRunSnapshot(sessionId, true), null)
}

/** The question as the provider reported it, else the choice the agent's screen shows. */
export function resolveGlanceNeed(
  run: AgentRunSnapshot | null,
  reason: AgentRunSnapshot['blockedReason'],
  dialog: TerminalScreenDigest['dialog'],
): SessionGlance['need'] {
  const summary = run?.state === 'waiting' ? run.blockedSummary : null
  const question = summary?.kind === 'question' ? summary.questions[0] : undefined
  return {
    reason: reason ?? summary?.kind ?? null,
    text: question?.question ?? dialog?.text ?? null,
    options: question?.options ?? dialog?.options ?? NOTHING,
  }
}

/**
 * Reads one session for one card. It subscribes to that session alone, and only to what the card
 * has room for, so a canvas full of cards costs what its visible text costs.
 */
export function useSessionGlance(
  nodeId: string,
  data: TerminalNodeData,
  room: GlanceRoom,
): SessionGlance {
  const { isAgent, observation } = resolveAgentPresentation(data)
  const isUnanswered = useIsAgentUnanswered(nodeId)
  const state = resolveWindowSignal(data) ?? (isAgent && isUnanswered ? 'finished' : 'idle')
  const run = useAgentRunSnapshot(data.sessionId, isAgent)
  const digest = useScreenDigest(nodeId, isAgent, room.lines > 0)
  const activity = useMemo(
    () => (isAgent && digest ? readActivity(nodeId, data.sessionId, digest) : null),
    [data.sessionId, digest, isAgent, nodeId],
  )

  const mayHaveReply = isAgent && (state === 'finished' || state === 'idle')
  const endedTurnId = run?.lastEndedTurn?.id ?? null
  // An agent that was resumed ended its last turn before this session saw it.
  const turnKey =
    mayHaveReply && (endedTurnId !== null || data.agent?.resumeSessionId)
      ? `${data.sessionId}:${endedTurnId ?? 'resumed'}`
      : null
  useEffect(() => {
    if (room.reply && turnKey !== null) {
      requestAgentReply(nodeId, turnKey, endedTurnId, data)
    }
  }, [data, endedTurnId, nodeId, room.reply, turnKey])
  const storedReply = useAgentReplyStore(store => store.replies[nodeId])
  const reply =
    room.reply && turnKey !== null && storedReply?.turnKey === turnKey ? storedReply.text : null

  const lines = useMemo(
    () => (digest ? pickGlanceLines(digest, room.lines) : NOTHING),
    [digest, room.lines],
  )
  const since = isAgent ? resolveGlanceSince(state, run, data.endedAt) : null
  const reason = observation?.blockedReason ?? run?.blockedReason ?? null
  const dialog = digest?.dialog ?? null
  const need = useMemo(
    () => (state === 'waiting' ? resolveGlanceNeed(run, reason, dialog) : null),
    [dialog, reason, run, state],
  )
  const isFullScreen = digest?.isFullScreen ?? false
  return useMemo(
    () => ({ state, since, need, reply, lines, isFullScreen, activity }),
    [activity, isFullScreen, lines, need, reply, since, state],
  )
}
