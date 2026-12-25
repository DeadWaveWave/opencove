import { useCallback, useSyncExternalStore } from 'react'
import type { AgentRunSnapshot } from '@shared/contracts/dto/agentRunState'
import { getPtyEventHub } from '../utils/ptyEventHub'

const nothingToStop = (): void => undefined

/**
 * What an Agent's live session last reported of its run (the turn it is on, the question it is
 * blocked by), or null. Read from the session, so none of it is written to a window or document.
 */
export function useAgentRun(sessionId: string | null): AgentRunSnapshot | null {
  const subscribe = useCallback(
    (onChange: () => void) =>
      sessionId ? getPtyEventHub().onSessionState(sessionId, onChange) : nothingToStop,
    [sessionId],
  )
  return useSyncExternalStore(subscribe, () =>
    sessionId ? (getPtyEventHub().getLatestSessionState(sessionId)?.agentRunState ?? null) : null,
  )
}

const secondListeners = new Set<() => void>()
let secondTimer: number | null = null

function subscribeToSeconds(onSecond: () => void): () => void {
  secondListeners.add(onSecond)
  secondTimer ??= window.setInterval(() => secondListeners.forEach(notify => notify()), 1000)
  return () => {
    secondListeners.delete(onSecond)
    if (secondListeners.size === 0 && secondTimer !== null) {
      window.clearInterval(secondTimer)
      secondTimer = null
    }
  }
}

/** Whole seconds since `sinceMs`; every reader shares one timer, so they all tick together. */
export function useElapsedSeconds(sinceMs: number): number {
  return useSyncExternalStore(subscribeToSeconds, () =>
    Math.max(0, Math.floor((Date.now() - sinceMs) / 1000)),
  )
}
