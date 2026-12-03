import { afterEach, describe, expect, it, vi } from 'vitest'
import { BrowserPtyClient } from '../../../src/app/renderer/browser/BrowserPtyClient'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function stubSnapshotResponse(windowsPty: unknown, include = true): void {
  vi.stubGlobal('window', {
    location: { protocol: 'http:', host: 'localhost:3000', search: '' },
    clearTimeout,
    setTimeout,
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: true,
            value: {
              sessionId: 'session-1',
              epoch: 1,
              appliedSeq: 3,
              presentationRevision: 3,
              cols: 80,
              rows: 24,
              bufferKind: 'normal',
              cursor: { x: 0, y: 0 },
              title: null,
              serializedScreen: 'ready',
              ...(include ? { windowsPty } : {}),
            },
          }),
          { status: 200 },
        ),
    ),
  )
}

describe('BrowserPtyClient presentation snapshot windowsPty', () => {
  it('returns the ConPTY object the Worker reports', async () => {
    stubSnapshotResponse({ backend: 'conpty', buildNumber: 19045 })

    const snapshot = await new BrowserPtyClient().presentationSnapshot({ sessionId: 'session-1' })

    expect(snapshot.windowsPty).toEqual({ backend: 'conpty', buildNumber: 19045 })
  })

  it('returns an explicit null as the answer', async () => {
    stubSnapshotResponse(null)

    const snapshot = await new BrowserPtyClient().presentationSnapshot({ sessionId: 'session-1' })

    expect(snapshot.windowsPty).toBeNull()
  })

  it.each([
    ['absent', undefined, false],
    ['garbage', { backend: 'conpty', buildNumber: 'x' }, true],
  ])('treats %s as unknown', async (_name, value, include) => {
    stubSnapshotResponse(value, include)

    const snapshot = await new BrowserPtyClient().presentationSnapshot({ sessionId: 'session-1' })

    expect('windowsPty' in snapshot && snapshot.windowsPty !== undefined).toBe(false)
  })

  it('returns a null result as the base did, without throwing', async () => {
    vi.stubGlobal('window', {
      location: { protocol: 'http:', host: 'localhost:3000', search: '' },
      clearTimeout,
      setTimeout,
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ __opencoveControlEnvelope: true, ok: true, value: null }), {
            status: 200,
          }),
      ),
    )

    await expect(
      new BrowserPtyClient().presentationSnapshot({ sessionId: 'session-1' }),
    ).resolves.toBeNull()
  })
})
