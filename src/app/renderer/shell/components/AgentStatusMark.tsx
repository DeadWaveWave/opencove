import React from 'react'
import { CheckIcon, CloseIcon, PauseIcon } from '@app/renderer/components/ui/pixelIcons'
import { useAgentRun, useElapsedSeconds } from '../hooks/useAgentRun'
import { formatElapsed } from '../utils/elapsed'

/** `finished` ended a turn you have not looked at; an Agent at rest wears no mark at all. */
export type AgentMarkState = 'working' | 'waiting' | 'finished' | 'failed'

function Elapsed({ sinceMs }: { sinceMs: number }): React.JSX.Element {
  return (
    <span className="agent-status-mark__time">{formatElapsed(useElapsedSeconds(sinceMs))}</span>
  )
}

/**
 * An Agent's state in one small mark, the same in the sidebar, the top bar and its list: three
 * cyan dots and the running time while it works, an amber pause while it waits for you, a check
 * when it finished. The words are the owner's to give; the mark is decoration to a screen reader.
 */
export function AgentStatusMark({
  state,
  sessionId = null,
}: {
  state: AgentMarkState
  /** Whose running turn to time; without it, or when nobody saw the turn begin, no time shows. */
  sessionId?: string | null
}): React.JSX.Element {
  const run = useAgentRun(state === 'working' ? sessionId : null)
  const startedAt = run?.state === 'working' ? (run.turn?.startedAt ?? null) : null
  return (
    <span className="agent-status-mark" data-state={state} aria-hidden="true">
      {state === 'working' ? (
        <>
          <span className="cove-status-pill__dots">
            <i />
            <i />
            <i />
          </span>
          {startedAt === null ? null : <Elapsed sinceMs={startedAt} />}
        </>
      ) : state === 'waiting' ? (
        <PauseIcon size={12} />
      ) : state === 'finished' ? (
        <CheckIcon size={12} />
      ) : (
        <CloseIcon size={12} />
      )}
    </span>
  )
}
