import { createAppError, OpenCoveAppError } from '../../../../shared/errors/appError'
import { readUnknownOutcome, unknownOutcomeDetails } from '../../../../shared/errors/unknownOutcome'
import type { ControlSurfaceContext } from '../types'
import type { MultiEndpointPtyRuntime } from '../ptyStream/multiEndpointPtyRuntime'
import type { PtyStreamHub } from '../ptyStream/ptyStreamHub'

/**
 * Self-protection at the owning layer, the same refusal as node.delete, for every entry point of
 * stop (session.stopNode, session.kill): a session grant stops its own node or session only with
 * includingSelf. Other callers (the person, plugins) are not a self.
 */
export function assertNotCallerUnlessIncluded(
  ctx: ControlSurfaceContext,
  input: { nodeId?: string | null; sessionId: string; includingSelf?: boolean },
): void {
  const auth = ctx.requestAuth
  if (auth?.kind !== 'session-grant' || input.includingSelf) {
    return
  }
  const { nodeId, sessionId } = auth.grant
  if ((!input.nodeId || nodeId !== input.nodeId) && sessionId !== input.sessionId) {
    return
  }
  const own = input.nodeId ? `terminal (${input.nodeId})` : `session (${input.sessionId})`
  // Not an authorization failure: the caller may stop itself once it says so explicitly.
  throw createAppError('common.invalid_input', {
    debugMessage: `This is your own ${own}; stopping it would end you. Nothing was changed. Pass includingSelf (CLI: --including-self) to stop it anyway.`,
    details: {
      reason: 'including_self_required',
      ...(input.nodeId ? { nodeId: input.nodeId } : { sessionId: input.sessionId }),
    },
  })
}

/**
 * What a requested stop did. A remote Worker did not confirm the kill: `stop_failed` when it refused it
 * or was not reached, `stop_unknown` when its answer was lost.
 */
export type SessionStopOutcome = 'stopped' | 'stop_failed' | 'stop_unknown'

/** What the caller is told of a stop that was not confirmed. */
export function unconfirmedStop(outcome: Exclude<SessionStopOutcome, 'stopped'>) {
  return {
    session: 'stop_failed' as const,
    ...(outcome === 'stop_unknown' ? unknownOutcomeDetails('home_to_worker') : {}),
  }
}

function isSessionNotFound(error: unknown): boolean {
  return error instanceof OpenCoveAppError && error.code === 'session.not_found'
}

type StopRuntime = Pick<MultiEndpointPtyRuntime, 'kill'> &
  Partial<Pick<MultiEndpointPtyRuntime, 'killConfirmed' | 'getSessionRoute'>>

/**
 * A kill that says whether it happened: a remote route is awaited until the remote Worker confirms
 * it (rejects when it does not), a local kill throws as it does. A remote Worker that no longer
 * knows the session (`session.not_found`) means it is gone, which is what the kill wanted. Every
 * close path (session.stopNode, session.kill, node.delete, space.archive) kills through this.
 */
export async function killSessionConfirmed(
  ptyRuntime: StopRuntime,
  sessionId: string,
): Promise<void> {
  const route = ptyRuntime.getSessionRoute?.(sessionId)
  if (!ptyRuntime.killConfirmed || !route || route.kind === 'local') {
    ptyRuntime.kill(sessionId)
    return
  }
  try {
    await ptyRuntime.killConfirmed(sessionId)
  } catch (error) {
    if (!isSessionNotFound(error)) {
      throw error
    }
  }
}

/**
 * Ends a session on request: its exit is not the process's own (terminal run `stopped`). The stop
 * mark is set before the kill, because the exit the kill causes can reach the hub before the kill
 * is answered (a remote exit travels on the stream connection). When the kill did not happen the
 * mark is cleared again: a local kill that throws propagates, and a remote kill the remote Worker
 * did not confirm is `stop_failed` or `stop_unknown`. A session the hub already shows exited is a
 * no-op success, and a remote Worker that no longer knows the session (`session.not_found`) means it
 * is gone: stopped.
 */
export async function stopSessionProcess(
  deps: {
    ptyStreamHub: Pick<PtyStreamHub, 'noteStopRequested'> &
      Partial<Pick<PtyStreamHub, 'clearStopRequested' | 'observeSessionProcess'>>
    ptyRuntime: StopRuntime
  },
  sessionId: string,
): Promise<SessionStopOutcome> {
  if (deps.ptyStreamHub.observeSessionProcess?.(sessionId)?.status === 'exited') {
    return 'stopped'
  }
  const route = deps.ptyRuntime.getSessionRoute?.(sessionId)
  const remote = !!deps.ptyRuntime.killConfirmed && !!route && route.kind !== 'local'
  deps.ptyStreamHub.noteStopRequested?.(sessionId)
  try {
    await killSessionConfirmed(deps.ptyRuntime, sessionId)
  } catch (error) {
    deps.ptyStreamHub.clearStopRequested?.(sessionId)
    if (remote) {
      return readUnknownOutcome(error) ? 'stop_unknown' : 'stop_failed'
    }
    throw error
  }
  return 'stopped'
}
