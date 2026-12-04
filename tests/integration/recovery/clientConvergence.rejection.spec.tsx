import { afterEach, expect, it } from 'vitest'
import { Client } from '../../support/convergence/client'
import type { Adapter } from '../../support/convergence/server'
import { value } from '../../support/convergence/fixture'
import { writeRawPersistedState } from '@contexts/workspace/presentation/renderer/utils/persistence/write'
import { getPendingPublication } from '@contexts/workspace/presentation/renderer/utils/persistence/publicationState'
import { flushScheduledPersistedStateWriteAsync } from '@contexts/workspace/presentation/renderer/utils/persistence/schedule'
import { getPersistencePort } from '@contexts/workspace/presentation/renderer/utils/persistence/port'

let client: Client | undefined
afterEach(async () => {
  await client?.close()
  client = undefined
})
it.each(['local', 'remote', 'web', 'raw', 'raw-remote', 'raw-web'] as Adapter[])(
  'continues saving after actual %s validation envelopes',
  async adapter => {
    const c = (client = new Client(false, adapter, 'committed'))
    // Local/raw uses SQLite's legacy reason unknown; Web/remote structured writes use an error envelope.
    const raw = await writeRawPersistedState('{')
    expect(raw).toMatchObject({
      ok: false,
      reason: 'unknown',
      outcome: 'rejected',
      error: { code: 'persistence.invalid_state' },
    })
    expect(getPendingPublication()).toBeNull()
    expect(await getPersistencePort()!.writeAppState(null)).toMatchObject({
      ok: false,
      outcome: 'rejected',
      error: { code: 'persistence.invalid_state' },
    })
    await c.step('rename')
    expect(await c.write()).toMatchObject({ ok: true })
    await c.quiet()
    expect(c.server.model.value.name).toBe('user-0')
  },
)

it.each(['local', 'remote', 'web', 'raw', 'raw-remote', 'raw-web'] as Adapter[])(
  'still pulls a newer shared revision after its own %s save is rejected',
  async adapter => {
    const c = (client = new Client(false, adapter, 'rejected'))
    await c.step('connect-delivery')
    // A local title edit whose scheduled save the server rejects: no pending
    // publication is recorded for a rejection, so the last-flush flag is the
    // only thing standing between this client and the next shared revision.
    // The remote keeps conflicting (as a moving writer does in #911) so the
    // three-attempt writer exhausts instead of succeeding on its retry.
    const serverWrite = c.server.write.bind(c.server)
    c.server.write = (state, raw = false) => {
      c.server.response = 'rejected'
      return serverWrite(state, raw)
    }
    await c.step('title')
    await c.step('schedule')
    expect(await flushScheduledPersistedStateWriteAsync()).toBe(false)
    expect(getPendingPublication()).toBeNull()
    c.server.write = serverWrite
    // Another client writes; this client makes no further local edit.
    await c.step('third-party')
    await c.settle()
    // #911 I1: pulling never stops because the last save failed.
    expect(value(c.state()).name).toBe(c.server.model.value.name)
    // The unsaved local edit is rebased onto the newer snapshot, not dropped.
    expect(value(c.state()).title).toBe('user-0')
    await c.quiet()
  },
)
