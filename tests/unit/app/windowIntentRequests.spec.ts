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
