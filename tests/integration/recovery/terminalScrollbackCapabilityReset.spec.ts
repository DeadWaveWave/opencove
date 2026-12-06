import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearWorkerConnectionFailure,
  reportWorkerConnectionFailure,
} from '@app/renderer/shell/hooks/workerSync/workerConnectionState'
import { resetTerminalScrollbackCapability } from '@contexts/workspace/presentation/renderer'
import { publishTerminalScrollback } from '@contexts/workspace/presentation/renderer/utils/persistence/terminalScrollbackPublication'
import { flushScheduledScrollbackWrites } from '@contexts/workspace/presentation/renderer/utils/persistence/scrollbackSchedule'

/**
 * #919: the answer "this Worker checkpoints scrollback" is cached per connection, and a cached
 * "true" loses data once the connection reaches an older Worker. Losing or recovering the
 * connection must therefore drop it. The `invoke` mock stays the same object throughout, so only
 * the reset wiring can make the second publish ask again.
 */
const original = window.opencoveApi

afterEach(() => {
  resetTerminalScrollbackCapability()
  window.opencoveApi = original
})

async function settle(): Promise<void> {
  for (let tick = 0; tick < 6; tick += 1) {
    await Promise.resolve()
  }
  flushScheduledScrollbackWrites()
  await Promise.resolve()
}

describe.each([
  ['reportWorkerConnectionFailure', () => reportWorkerConnectionFailure(new Error('lost'))],
  ['clearWorkerConnectionFailure', () => clearWorkerConnectionFailure()],
])('capability answer after %s', (_name, reconnect) => {
  it('is asked again, so an older Worker gets its upload', async () => {
    let features: Record<string, unknown> = { terminalScrollbackCheckpointV1: true }
    const writeNodeScrollback = vi.fn(async () => ({ ok: true, level: 'full', bytes: 0 }))
    window.opencoveApi = {
      persistence: { writeNodeScrollback },
      controlSurface: { invoke: vi.fn(async () => ({ ok: true, features })) },
    } as never
    const publish = async () => {
      publishTerminalScrollback({ nodeId: 'node-1', sessionId: 'session-1', scrollback: 'OUT' })
      await settle()
    }

    await publish()
    expect(writeNodeScrollback).not.toHaveBeenCalled()

    features = {}
    await publish()
    // Still the cached answer: the connection did not change.
    expect(writeNodeScrollback).not.toHaveBeenCalled()

    reconnect()
    await publish()
    expect(writeNodeScrollback).toHaveBeenCalledTimes(1)
  })
})
