// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { WebSessionManager } from '../../../src/app/main/controlSurface/http/webSessionManager'
import { agentsMayOpenWebSessions } from '../../../src/contexts/settings/domain'

const now = new Date('2026-12-13T00:00:00.000Z')

function opened(manager: WebSessionManager, byAgent: boolean) {
  const { ticket } = manager.issueTicket(now, '/', { byAgent })
  const claim = manager.claimTicket(now, ticket)
  expect(claim).not.toBeNull()
  return claim!.cookieValue
}

describe('a Web session an agent opened', () => {
  it('ends when agents may no longer open one, and the others stay', () => {
    const manager = new WebSessionManager()
    const agent = opened(manager, true)
    const app = opened(manager, false)
    const signedIn = manager.issueSession(now).cookieValue
    const invalidated = vi.fn()
    manager.onInvalidate(invalidated)

    const agentGeneration = manager.resolveCookieGeneration(now, agent)!
    const ended = manager.setAgentSessionsAllowed(false)

    // The generation returned names the ended sessions' open streams, and no other session's.
    expect(ended).toEqual({ previousGeneration: agentGeneration })
    expect(agentGeneration).toBeLessThan(0)
    expect(manager.resolveCookieGeneration(now, app)).toBe(0)
    expect(manager.resolveCookieGeneration(now, signedIn)).toBe(0)
    expect(manager.validateCookie(now, agent)).toBe(false)
    expect(invalidated).toHaveBeenCalledTimes(1)
  })

  it('is not opened by a ticket issued before the setting turned off', () => {
    const manager = new WebSessionManager()
    const { ticket } = manager.issueTicket(now, '/', { byAgent: true })
    const own = manager.issueTicket(now, '/')
    manager.setAgentSessionsAllowed(false)
    expect(manager.claimTicket(now, ticket)).toBeNull()
    expect(manager.claimTicket(now, own.ticket)).not.toBeNull()

    // A ticket issued while it is off opens nothing either, even once it is on again.
    const late = manager.issueTicket(now, '/', { byAgent: true })
    expect(manager.claimTicket(now, late.ticket)).toBeNull()
    manager.setAgentSessionsAllowed(true)
    expect(manager.claimTicket(now, ticket)).toBeNull()
    expect(manager.validateCookie(now, opened(manager, true))).toBe(true)
  })

  it('reports nothing when there was nothing to end', () => {
    const manager = new WebSessionManager()
    const app = opened(manager, false)
    const invalidated = vi.fn()
    manager.onInvalidate(invalidated)
    expect(manager.setAgentSessionsAllowed(false)).toBeNull()
    expect(manager.setAgentSessionsAllowed(false)).toBeNull()
    expect(manager.setAgentSessionsAllowed(true)).toBeNull()
    expect(invalidated).not.toHaveBeenCalled()
    expect(manager.validateCookie(now, app)).toBe(true)
  })

  it('ends with every other session when the Web auth generation rotates', () => {
    const manager = new WebSessionManager()
    const agent = opened(manager, true)
    const app = opened(manager, false)
    expect(manager.invalidateAll()).toEqual({ previousGeneration: 0, generation: 1 })
    expect(manager.validateCookie(now, agent)).toBe(false)
    expect(manager.validateCookie(now, app)).toBe(false)
    // Sessions opened afterwards never share a generation with the ones that ended.
    const again = manager.resolveCookieGeneration(now, opened(manager, true))!
    expect(again).toBeLessThan(-1)
  })
})

describe('whether the saved settings let an agent open a Web session', () => {
  it.each([
    [undefined, true],
    [{}, true],
    [{ agentControlLevel: 'operator', agentWorkerAccess: true }, true],
    [{ agentControlLevel: 'collaborator' }, false],
    [{ agentControlLevel: 'operator', agentWorkerAccess: false }, false],
    [{ agentControlLevel: 'collaborator', agentWorkerAccess: true }, false],
    [{ agentControlLevel: 'everything' }, false],
    [{ agentWorkerAccess: 'yes' }, false],
  ])('%j -> %s', (settings, allowed) => {
    expect(agentsMayOpenWebSessions(settings)).toBe(allowed)
  })
})
