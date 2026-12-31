/**
 * The desktop app asks. A browser tab does not: an Operator-level agent can open one and act there
 * as the person. E2E windows ask only when their test wants it.
 */
export function windowAsksAboutAgentAccess(): boolean {
  const meta = window.opencoveApi?.meta
  return (
    meta?.runtime === 'electron' && (!meta.isTest || meta.allowAgentAccessNoticeInTests === true)
  )
}
