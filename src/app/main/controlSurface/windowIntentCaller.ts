import type { ControlSurfaceContext } from './types'

/**
 * Who a window request counts against on its own: a session grant's agent (its node, else its
 * session). Other callers (the owner's CLI, desktop and web clients) share only the global cap.
 */
export function windowIntentCaller(ctx: ControlSurfaceContext): string | undefined {
  const auth = ctx.requestAuth
  return auth?.kind === 'session-grant'
    ? `grant:${auth.grant.nodeId ?? auth.grant.sessionId}`
    : undefined
}
