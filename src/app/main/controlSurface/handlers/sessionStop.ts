import { createAppError } from '../../../../shared/errors/appError'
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

/** What a requested stop did: `stop_failed` when a remote Worker did not confirm the kill. */
export type SessionStopOutcome = 'stopped' | 'stop_failed'

/**
 * Ends a session on request: its exit is not the process's own (terminal run `stopped`). The stop
 * mark is written only once the kill was done: a local kill that throws stopped nothing (it
 * propagates), and a remote kill is awaited (where the runtime can answer it) and, when the remote
 * Worker does not confirm it, is reported `stop_failed` without the mark. The exit it causes
 * arrives asynchronously, after this mark.
 */
export async function stopSessionProcess(
  deps: {
    ptyStreamHub: Pick<PtyStreamHub, 'noteStopRequested'>
    ptyRuntime: Pick<MultiEndpointPtyRuntime, 'kill'> &
      Partial<Pick<MultiEndpointPtyRuntime, 'killConfirmed' | 'getSessionRoute'>>
  },
  sessionId: string,
): Promise<SessionStopOutcome> {
  const route = deps.ptyRuntime.getSessionRoute?.(sessionId)
  if (deps.ptyRuntime.killConfirmed && route && route.kind !== 'local') {
    try {
      await deps.ptyRuntime.killConfirmed(sessionId)
    } catch {
      return 'stop_failed'
    }
  } else {
    deps.ptyRuntime.kill(sessionId)
  }
  deps.ptyStreamHub.noteStopRequested?.(sessionId)
  return 'stopped'
}
