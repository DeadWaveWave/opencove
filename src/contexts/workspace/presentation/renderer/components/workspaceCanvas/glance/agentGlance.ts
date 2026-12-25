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
  type TerminalScreenReader,
} from '../../terminalNode/terminalScreenDigest'
import { followAgentActivity, readAgentActivity, type AgentActivity } from './agentActivity'
import { readAgentFacts, type AgentFacts } from './agentFacts'
import { requestAgentReply, useAgentReplyStore } from './sessionGlanceStore'
import { readDigestStat, type TerminalStat } from './terminalStat'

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
  /** Who the agent is and what it is there for; null for a plain terminal. */
  facts: AgentFacts | null
  /** The one fact a plain terminal's last output comes down to; null for an agent. */
  stat: TerminalStat | null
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
  { sessionId, isAgent }: TerminalScreenReader,
  enabled: boolean,
): TerminalScreenDigest | null {
  const subscribe = useCallback(
    (listener: () => void) =>
      enabled
        ? subscribeTerminalScreenDigest(nodeId, { sessionId, isAgent }, listener)
        : () => undefined,
    [enabled, isAgent, nodeId, sessionId],
  )
  const digest = useSyncExternalStore(subscribe, () => readTerminalScreenDigest(nodeId, sessionId))
  return enabled ? digest : null
}

interface AgentReading {
  /** Whose screen it was. */
  runKey: string
  digest: TerminalScreenDigest
  activity: AgentActivity
  /** As its header named it. */
  model: string | null
}

/** Transient: what each agent is and did last, also once it has scrolled off its screen. */
const agentReadings = new Map<string, AgentReading>()

/** Two screens that share one of the older one's last lines have nothing between them. */
const OVERLAP_LINES = 4

function readAgent(nodeId: string, runKey: string, digest: TerminalScreenDigest): AgentReading {
  const last = agentReadings.get(nodeId)
  const previous = last?.runKey === runKey ? last : null
  if (previous?.digest === digest) {
    return previous
  }
  const activity =
    previous && previous.digest.lines === digest.lines && previous.digest.dialog === digest.dialog
      ? previous.activity
      : followAgentActivity(
          previous?.activity ?? null,
          readAgentActivity(digest),
          previous?.digest.lines.slice(-OVERLAP_LINES).some(line => digest.lines.includes(line)) ??
            false,
        )
  const model = digest.chrome?.model ?? previous?.model ?? null
  const reading = { runKey, digest, activity, model }
  agentReadings.set(nodeId, reading)
  return reading
}

/** "… +12 lines": the program's own note that it does not show everything. */
const MORE_LINES = /^\s*…\s*\+\d+ lines?\b/u

/** The newest lines, or the first ones of a full-screen program, without their shared indent. */
export function pickGlanceLines(
  { lines, isFullScreen }: Pick<TerminalScreenDigest, 'lines' | 'isFullScreen'>,
  count: number,
): readonly string[] {
  const said = lines.filter(line => !MORE_LINES.test(line))
  if (count <= 0 || said.length === 0) {
    return NOTHING
  }
  const picked = isFullScreen ? said.slice(0, count) : said.slice(-count)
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

/**
 * What a session does and since when: all a card can say without reading its screen. It is `idle`
 * where there is no session.
 */
export function useSessionState(
  nodeId: string,
  data: TerminalNodeData | null,
): Pick<SessionGlance, 'state' | 'since'> & { run: AgentRunSnapshot | null } {
  const isAgent = data !== null && resolveAgentPresentation(data).isAgent
  const isUnanswered = useIsAgentUnanswered(nodeId)
  const run = useAgentRunSnapshot(data?.sessionId ?? '', isAgent)
  const signal = data ? resolveWindowSignal(data) : null
  const state = signal ?? (isAgent && isUnanswered ? 'finished' : 'idle')
  return { state, since: isAgent ? resolveGlanceSince(state, run, data.endedAt) : null, run }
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

/** The same object until one of the facts changes, whatever else the agent prints. */
function useAgentFacts(
  { agent }: TerminalNodeData,
  isAgent: boolean,
  reading: AgentReading | null,
): AgentFacts | null {
  const asked = reading?.activity.asked ?? null
  const model = reading?.model ?? null
  const tokens = reading?.digest.chrome?.tokens ?? null
  const contextLeft = reading?.digest.chrome?.contextLeft ?? null
  return useMemo(
    () => (isAgent ? readAgentFacts(agent, asked, { model, tokens, contextLeft }) : null),
    [agent, asked, contextLeft, isAgent, model, tokens],
  )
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
  const { state, since, run } = useSessionState(nodeId, data)
  const { sessionId } = data
  const digest = useScreenDigest(nodeId, { sessionId, isAgent }, room.lines > 0)
  // One shell can run one agent after the other.
  const runKey = `${sessionId}:${data.agentOverlay?.startedAtMs ?? ''}`
  const reading = useMemo(
    () => (isAgent && digest ? readAgent(nodeId, runKey, digest) : null),
    [digest, isAgent, nodeId, runKey],
  )
  const activity = reading?.activity ?? null
  const facts = useAgentFacts(data, isAgent, reading)
  const stat = isAgent || !digest ? null : readDigestStat(digest)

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
  const reason = observation?.blockedReason ?? run?.blockedReason ?? null
  const dialog = digest?.dialog ?? null
  const need = useMemo(
    () => (state === 'waiting' ? resolveGlanceNeed(run, reason, dialog) : null),
    [dialog, reason, run, state],
  )
  const isFullScreen = digest?.isFullScreen ?? false
  return useMemo(
    () => ({ state, since, need, reply, lines, isFullScreen, activity, facts, stat }),
    [activity, facts, isFullScreen, lines, need, reply, since, stat, state],
  )
}
