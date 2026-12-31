// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearWorkerConnectionFailure,
  reportWorkerConnectionFailure,
} from '@app/renderer/shell/hooks/workerSync/workerConnectionState'
import { useAppStore } from '@app/renderer/shell/store/useAppStore'
import { resetTerminalScrollbackCapability } from '@contexts/workspace/presentation/renderer'
import { publishTerminalScrollback } from '@contexts/workspace/presentation/renderer/utils/persistence/terminalScrollbackPublication'
import { flushScheduledScrollbackWrites } from '@contexts/workspace/presentation/renderer/utils/persistence/scrollbackSchedule'

/**
 * #919: the answer "this Worker checkpoints scrollback" is cached per connection, and a cached
 * "true" loses data once the connection reaches an older Worker. Losing or recovering the
 * connection must therefore drop it. A successful pull clears the failure state too, and pulls
 * happen on every remote commit, so a pull on a healthy connection must keep the answer. The
 * `invoke` mock stays the same object throughout, so only the reset wiring can make a publish ask
 * again.
 */
const original = window.opencoveApi

beforeEach(() => {
  useAppStore.setState({ workerConnectionError: null })
})

afterEach(() => {
  resetTerminalScrollbackCapability()
  useAppStore.setState({ workerConnectionError: null })
  window.opencoveApi = original
})

async function settle(): Promise<void> {
  for (let tick = 0; tick < 6; tick += 1) {
    await Promise.resolve()
  }
  flushScheduledScrollbackWrites()
  await Promise.resolve()
}

function connectRenderer() {
  const worker = { features: { terminalScrollbackCheckpointV1: true } as Record<string, unknown> }
  const writeNodeScrollback = vi.fn(async () => ({ ok: true, level: 'full', bytes: 0 }))
  const invoke = vi.fn(async () => ({ ok: true, features: worker.features }))
  window.opencoveApi = {
    persistence: { writeNodeScrollback },
    controlSurface: { invoke },
  } as never
  const publish = async () => {
    publishTerminalScrollback({ nodeId: 'node-1', sessionId: 'session-1', scrollback: 'OUT' })
    await settle()
  }
  return { worker, writeNodeScrollback, invoke, publish }
}

describe('the capability answer of a renderer', () => {
  it('is asked again after the connection is lost, so an older Worker gets its upload', async () => {
    const { worker, writeNodeScrollback, publish } = connectRenderer()

    await publish()
    expect(writeNodeScrollback).not.toHaveBeenCalled()

    worker.features = {}
    await publish()
    // Still the cached answer: the connection did not change.
    expect(writeNodeScrollback).not.toHaveBeenCalled()

    reportWorkerConnectionFailure(new Error('lost'))
    await publish()
    expect(writeNodeScrollback).toHaveBeenCalledTimes(1)
  })

  it('is asked again when the connection recovers, so an older Worker gets its upload', async () => {
    const { worker, writeNodeScrollback, publish } = connectRenderer()

    reportWorkerConnectionFailure(new Error('lost'))
    await publish()
    expect(writeNodeScrollback).not.toHaveBeenCalled()

    // The connection comes back to an older Worker.
    worker.features = {}
    clearWorkerConnectionFailure()
    await publish()
    expect(writeNodeScrollback).toHaveBeenCalledTimes(1)
  })

  it('is kept by a pull on a connection that never failed', async () => {
    const { worker, writeNodeScrollback, invoke, publish } = connectRenderer()

    await publish()
    expect(invoke).toHaveBeenCalledTimes(1)

    // Only a reset could reveal this: the cached "true" must win.
    worker.features = {}
    clearWorkerConnectionFailure()
    await publish()
    clearWorkerConnectionFailure()
    await publish()

    expect(invoke).toHaveBeenCalledTimes(1)
    expect(writeNodeScrollback).not.toHaveBeenCalled()
  })
})
