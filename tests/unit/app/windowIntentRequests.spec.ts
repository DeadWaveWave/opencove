// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WindowIntentRequests } from '../../../src/app/main/controlSurface/windowIntentRequests'

const windows = { claimWindowMs: 3_000, outcomeWindowMs: 20_000 }

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('WindowIntentRequests', () => {
  it('grants one claim and reports the window outcome ok', async () => {
    const requests = new WindowIntentRequests()
    const handle = requests.open('node-123', 'one')
    handle.notified(2)
    const settled = handle.settle(windows)
    const first = requests.claim(handle.requestId)
    expect(first).toMatchObject({ granted: true, nodeId: 'node-123' })
    expect(requests.claim(handle.requestId)).toEqual({ granted: false })
    if (!first.granted) {
      throw new Error('not granted')
    }
    expect(requests.complete(handle.requestId, first.claimId, { ok: true })).toBe(true)
    await expect(settled).resolves.toEqual({
      notified: 2,
      claimed: 1,
      outcomes: [{ ok: true }],
      completed: true,
    })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reports a failed outcome with its message and ignores a duplicate or late completion', async () => {
    const requests = new WindowIntentRequests()
    const handle = requests.open('node-123', 'one')
    handle.notified(1)
    const settled = handle.settle(windows)
    const claim = requests.claim(handle.requestId)
    if (!claim.granted) {
      throw new Error('not granted')
    }
    expect(requests.complete(handle.requestId, claim.claimId, { ok: false, message: 'gone' })).toBe(
      true,
    )
    expect(requests.complete(handle.requestId, claim.claimId, { ok: true })).toBe(false)
    const report = await settled
    expect(report).toMatchObject({ claimed: 1, outcomes: [{ ok: false, message: 'gone' }] })
    expect(requests.complete(handle.requestId, claim.claimId, { ok: true })).toBe(false)
    expect(requests.claim(handle.requestId)).toEqual({ granted: false })
  })

  it('ends the claim phase as soon as every notified window declined', async () => {
    const requests = new WindowIntentRequests()
    const handle = requests.open('node-123', 'one')
    handle.notified(2)
    const settled = handle.settle(windows)
    requests.decline(handle.requestId)
    requests.decline(handle.requestId)
    await expect(settled).resolves.toMatchObject({ claimed: 0, completed: true })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('expires unclaimed after the claim window and refuses a late claim', async () => {
    const requests = new WindowIntentRequests()
    const handle = requests.open('node-123', 'one')
    handle.notified(1)
    const settled = handle.settle(windows)
    await vi.advanceTimersByTimeAsync(3_000)
    await expect(settled).resolves.toMatchObject({ claimed: 0 })
    expect(requests.claim(handle.requestId)).toEqual({ granted: false })
  })

  it('reports an accepted request without outcome when the window stays silent', async () => {
    const requests = new WindowIntentRequests()
    const handle = requests.open('node-123', 'one')
    handle.notified(1)
    const settled = handle.settle(windows)
    const claim = requests.claim(handle.requestId)
    if (!claim.granted) {
      throw new Error('not granted')
    }
    await vi.advanceTimersByTimeAsync(20_000)
    await expect(settled).resolves.toEqual({
      notified: 1,
      claimed: 1,
      outcomes: [],
      completed: false,
    })
    expect(requests.complete(handle.requestId, claim.claimId, { ok: true })).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('collects every window in "every" mode and finishes when all answered', async () => {
    const requests = new WindowIntentRequests()
    const handle = requests.open('node-123', 'every')
    handle.notified(3)
    const settled = handle.settle(windows)
    const a = requests.claim(handle.requestId)
    const b = requests.claim(handle.requestId)
    requests.decline(handle.requestId)
    if (!a.granted || !b.granted) {
      throw new Error('not granted')
    }
    requests.complete(handle.requestId, a.claimId, { ok: true })
    requests.complete(handle.requestId, b.claimId, { ok: true })
    await expect(settled).resolves.toMatchObject({ claimed: 2, completed: true })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ends at once when no client was notified', async () => {
    const requests = new WindowIntentRequests()
    const handle = requests.open('node-123', 'every')
    handle.notified(0)
    await expect(handle.settle(windows)).resolves.toEqual({
      notified: 0,
      claimed: 0,
      outcomes: [],
      completed: true,
    })
    expect(requests.claim(handle.requestId)).toEqual({ granted: false })
  })
})

describe('WindowIntentRequests: one caller cannot take every slot', () => {
  const callerFull = expect.objectContaining({
    code: 'common.unavailable',
    debugMessage: expect.stringContaining('You already have 4 requests waiting'),
    details: { reason: 'window_requests_per_caller_full', retryable: true },
  })

  it('refuses a caller its fifth pending request while another caller still gets a slot', () => {
    const requests = new WindowIntentRequests()
    for (let index = 0; index < 4; index++) {
      requests.open(`node-${index}`, index === 0 ? 'one' : 'every', 'grant:agent-a')
    }
    expect(() => requests.open('node-4', 'every', 'grant:agent-a')).toThrow(callerFull)
    expect(() => requests.open('node-4', 'one', 'grant:agent-a')).toThrow(callerFull)
    expect(requests.open('node-4', 'every', 'grant:agent-b').joined).toBe(false)
    // Joining a request already pending for the node takes no slot.
    expect(requests.open('node-0', 'one', 'grant:agent-a').joined).toBe(true)
    // A caller that is not a session grant keeps only the global cap.
    for (let index = 0; index < 27; index++) {
      requests.open(`owner-${index}`, 'every')
    }
    expect(() => requests.open('owner-extra', 'every')).toThrow(
      expect.objectContaining({
        details: { reason: 'window_requests_full', retryable: true },
      }),
    )
  })

  it('releases a caller slot on completion, timeout, decline and expiry', async () => {
    const requests = new WindowIntentRequests()
    const caller = 'grant:agent-a'
    const handles = Array.from({ length: 4 }, (_, index) =>
      requests.open(`node-${index}`, 'every', caller),
    )
    const shortWindows = { claimWindowMs: 1_000, outcomeWindowMs: 1_000 }

    // Completion.
    handles[0]!.notified(1)
    const completed = handles[0]!.settle(shortWindows)
    const claim = requests.claim(handles[0]!.requestId)
    requests.complete(handles[0]!.requestId, (claim as { claimId: string }).claimId, { ok: true })
    await completed
    const reopened = requests.open('node-a', 'every', caller)
    expect(() => requests.open('node-x', 'every', caller)).toThrow(callerFull)

    // Timeout.
    handles[1]!.notified(1)
    const timedOut = handles[1]!.settle(shortWindows)
    await vi.advanceTimersByTimeAsync(1_000)
    await timedOut
    requests.open('node-b', 'every', caller)
    expect(() => requests.open('node-x', 'every', caller)).toThrow(callerFull)

    // Decline.
    handles[2]!.notified(1)
    const declined = handles[2]!.settle(shortWindows)
    requests.decline(handles[2]!.requestId)
    await declined
    requests.open('node-c', 'every', caller)
    expect(() => requests.open('node-x', 'every', caller)).toThrow(callerFull)

    // Expiry (the caller's request ended before any broadcast).
    reopened.expire()
    expect(requests.open('node-d', 'every', caller).joined).toBe(false)
  })
})
