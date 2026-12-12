/**
 * A terminal node's run record: how the session it holds started and ended.
 *
 * Owner: the Worker that observed the PTY exit (the session-exit recorder). It writes only
 * `exitCode` and `endedAt`, and only on the node that still holds the exited session. A recorded
 * end without an exit code (`endedAt` set, `exitCode` null) is a stop: the exit followed a stop
 * request and its 0 was a signal death, not the process's own result. `startedAt`
 * is written once at creation; `status` keeps its agent-only meaning and is never written for a
 * terminal. A new session (relaunch, hydration) arrives with its own binding and blank fields.
 */
export type TerminalRunState = 'running' | 'exited' | 'unknown'

export type TerminalSessionExit = {
  sessionId: string
  exitCode: number
  endedAt: string
  /** The exit followed a stop request (session.stopNode, session.kill) on this Worker. */
  stopped?: boolean
}
/** `exitCode: null` records a stop (see `endedFields`): durable across a Worker restart. */
export type TerminalSessionExitPlan = { exitCode: number | null; endedAt: string }

/** What this Worker observes of a session right now; `absent` means it cannot observe it. */
export type TerminalSessionObservation = {
  status: 'running' | 'exited' | 'absent'
  exitCode: number | null
  /** This Worker ended the session on request (session.stopNode). */
  stopped?: boolean
}

export type TerminalRunView = {
  state: TerminalRunState
  sessionId: string | null
  exitCode: number | null
  stopped?: true
  startedAt: string | null
  endedAt: string | null
  command: string | null
}

/**
 * A process killed on request has no exit code of its own: the PTY reports a signal death as 0,
 * so a stopped session's 0 is reported as null (unknown), never as a clean exit.
 */
function endedFields(
  exitCode: number,
  stopped: boolean,
): Pick<TerminalRunView, 'exitCode' | 'stopped'> {
  return stopped ? { stopped: true, exitCode: exitCode === 0 ? null : exitCode } : { exitCode }
}

/**
 * The only definition of what a PTY exit does to a terminal node. The exit applies to the terminal
 * that still holds the exited session and whose end was not recorded yet, so a replayed exit is a
 * no-op and an empty session id never matches.
 */
export function planTerminalSessionExit(
  node: { kind: string; sessionId?: string | null; endedAt?: string | null },
  exit: TerminalSessionExit,
): TerminalSessionExitPlan | null {
  if (node.kind !== 'terminal' || exit.sessionId === '' || node.sessionId !== exit.sessionId) {
    return null
  }
  if (typeof node.endedAt === 'string' && node.endedAt.length > 0) {
    return null
  }
  return {
    exitCode: endedFields(exit.exitCode, exit.stopped === true).exitCode,
    endedAt: exit.endedAt,
  }
}

/**
 * Durable record first, then live observation. A session this Worker cannot observe is never
 * reported as running: after a Worker restart a dead session without a recorded end is `unknown`.
 */
export function resolveTerminalRun(
  node: {
    sessionId: string | null
    startedAt: string | null
    endedAt: string | null
    exitCode: number | null
  },
  observation: TerminalSessionObservation | null,
  command: string | null = null,
): TerminalRunView {
  const sessionId = node.sessionId && node.sessionId.length > 0 ? node.sessionId : null
  const base = { sessionId, startedAt: node.startedAt, command }
  const stopped = sessionId !== null && observation?.stopped === true
  if (node.endedAt && node.exitCode === null) {
    // The recorded stop: no exit code of its own, whether or not this Worker still observes it.
    return { ...base, state: 'exited', stopped: true, exitCode: null, endedAt: node.endedAt }
  }
  if (node.endedAt && typeof node.exitCode === 'number') {
    return {
      ...base,
      state: 'exited',
      ...endedFields(node.exitCode, stopped),
      endedAt: node.endedAt,
    }
  }
  if (sessionId && observation?.status === 'running') {
    return { ...base, state: 'running', exitCode: null, endedAt: null }
  }
  if (sessionId && observation?.status === 'exited' && typeof observation.exitCode === 'number') {
    // Observed, and the durable write is still in flight.
    return {
      ...base,
      state: 'exited',
      ...endedFields(observation.exitCode, stopped),
      endedAt: null,
    }
  }
  return { ...base, state: 'unknown', exitCode: null, endedAt: null }
}

export type TerminalSendCaller =
  | { kind: 'bearer' }
  | { kind: 'session-grant'; nodeId: string | null; createdTarget: boolean }

export type TerminalSendRefusal =
  | 'not_terminal'
  | 'hosts_agent'
  | 'not_running'
  | 'not_created_by_caller'

type TerminalSendDecision = { ok: true } | { ok: false; reason: TerminalSendRefusal }
const NOT_TERMINAL: TerminalSendDecision = { ok: false, reason: 'not_terminal' }

/**
 * Who may type into a terminal through `terminal.send`. An agent window is `not_terminal`. Input goes only to a plain terminal whose
 * session runs and hosts no observed agent; a session grant additionally needs the terminal to come
 * from its own creation tree (the caller itself is never a target).
 */
export function decideTerminalSend(input: {
  nodeKind: string
  sessionRunning: boolean
  hostsAgent: boolean
  caller: TerminalSendCaller
  targetIsCaller: boolean
}): TerminalSendDecision {
  if (input.nodeKind !== 'terminal') {
    return NOT_TERMINAL
  }
  if (input.hostsAgent) {
    return { ok: false, reason: 'hosts_agent' }
  }
  if (
    input.caller.kind === 'session-grant' &&
    (!input.caller.nodeId || input.targetIsCaller || !input.caller.createdTarget)
  ) {
    return { ok: false, reason: 'not_created_by_caller' }
  }
  if (!input.sessionRunning) {
    return { ok: false, reason: 'not_running' }
  }
  return { ok: true }
}
