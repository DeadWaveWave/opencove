// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { ServerResponse } from 'node:http'
import { WindowIntentRequests } from '../../../src/app/main/controlSurface/windowIntentRequests'
import {
  markSyncClientCannotAnswer,
  publishLiveSyncEvent,
} from '../../../src/app/main/controlSurface/http/publishSyncEvent'
import type { SyncEventPayload } from '../../../src/shared/contracts/dto'

describe('WindowIntentRequests', () => {
  it('bounds the pending requests and refuses a burst beyond it as retryable', () => {
    const requests = new WindowIntentRequests()
    const handles = Array.from({ length: 32 }, (_, index) =>
      requests.open(`node-${index}`, 'every'),
    )
    expect(() => requests.open('node-extra', 'every')).toThrow(
      expect.objectContaining({
        code: 'common.unavailable',
        details: { reason: 'window_requests_full', retryable: true },
      }),
    )
    handles[0]!.expire()
    expect(requests.open('node-extra', 'every').joined).toBe(false)
  })

  it('joins a second one-window request for the same node instead of opening another', async () => {
    const requests = new WindowIntentRequests()
    const first = requests.open('node-1', 'one')
    const second = requests.open('node-1', 'one')
    expect(second).toMatchObject({ joined: true, requestId: first.requestId })
    expect(requests.open('node-2', 'one').joined).toBe(false)
    first.notified(1)
    const claim = requests.claim(first.requestId)
    expect(claim.granted).toBe(true)
    requests.complete(first.requestId, (claim as { claimId: string }).claimId, { ok: true })
    const windows = { claimWindowMs: 60_000, outcomeWindowMs: 60_000 }
    const [a, b] = await Promise.all([first.settle(windows), second.settle(windows)])
    expect(a).toEqual({ notified: 1, claimed: 1, outcomes: [{ ok: true }], completed: true })
    expect(b).toEqual(a)
  })

  it('gives a claimant its first claim back instead of a second one', () => {
    const requests = new WindowIntentRequests()
    const request = requests.open('node-1', 'every')
    const first = requests.claim(request.requestId, 'window-a')
    expect(requests.claim(request.requestId, 'window-a')).toEqual(first)
    expect(requests.claim(request.requestId, 'window-b')).not.toEqual(first)
  })
})

describe('publishLiveSyncEvent', () => {
  it('counts only clients that can answer a window intent, but still delivers to every stream', () => {
    const written: string[] = []
    const stream = () => ({ write: (text: string) => written.push(text), end: () => {} })
    const window = stream()
    const grant = stream()
    markSyncClientCannotAnswer(grant as unknown as ServerResponse)
    const delivered = publishLiveSyncEvent({
      syncClients: new Set([window, grant] as unknown as ServerResponse[]),
      payload: { type: 'canvas.focus' } as unknown as SyncEventPayload,
      desktopSink: () => 2,
    })
    expect(delivered).toBe(3)
    expect(written.filter(text => text.startsWith('data:'))).toHaveLength(2)
  })
})
