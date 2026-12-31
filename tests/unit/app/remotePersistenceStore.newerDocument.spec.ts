import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRemotePersistenceStore } from '../../../src/app/main/controlSurface/remote/remotePersistenceStore'
import { newerDocument } from '../../support/newerDocumentFixture'

const endpoint = { hostname: '127.0.0.1', port: 4310, token: 'test' }

function envelope(body: Record<string, unknown>) {
  return {
    status: 200,
    text: async () => JSON.stringify({ __opencoveControlEnvelope: true, ...body }),
  }
}
const ok = (value: unknown) => envelope({ ok: true, value })
const revisionConflict = () =>
  envelope({
    ok: false,
    error: {
      code: 'persistence.invalid_state',
      debugMessage: 'sync.writeState revision conflict (base=1, current=2)',
    },
  })

function stubWorker(...answers: unknown[]) {
  const requests: Array<{ id: string }> = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      requests.push(JSON.parse(init.body) as { id: string })
      return answers.shift()
    }),
  )
  return requests
}
afterEach(() => vi.unstubAllGlobals())

describe('Desktop on a document of a newer version', () => {
  it('refuses to read it with the typed reason', async () => {
    stubWorker(ok({ revision: 2, state: newerDocument() }))
    await expect(
      createRemotePersistenceStore(async () => endpoint).readAppStateSnapshot!(),
    ).rejects.toMatchObject({
      code: 'persistence.saved_by_newer_version',
      params: { part: 'windowType', name: 'whiteboard', language: 'zh-CN' },
    })
  })

  it('keeps the general reason for a document that is broken', async () => {
    stubWorker(ok({ revision: 2, state: { ...newerDocument(), workspaces: [{ nodes: [{}] }] } }))
    await expect(
      createRemotePersistenceStore(async () => endpoint).readAppStateSnapshot!(),
    ).rejects.toMatchObject({ code: 'persistence.unavailable' })
  })

  it('does not write over it when another client saved it after the last read', async () => {
    const known = { ...newerDocument(), workspaces: [] }
    const requests = stubWorker(
      ok({ revision: 1, state: known }),
      revisionConflict(),
      ok({ revision: 2, state: newerDocument() }),
    )
    const store = createRemotePersistenceStore(async () => endpoint)
    await store.readAppStateSnapshot!()

    expect(await store.writeAppState(known, { baseRevision: 1 })).toMatchObject({
      ok: false,
      outcome: 'notSubmitted',
      error: { code: 'persistence.saved_by_newer_version', params: { name: 'whiteboard' } },
    })
    expect(requests.map(request => request.id)).toEqual([
      'sync.state',
      'sync.writeState',
      'sync.state',
    ])
  })
})
