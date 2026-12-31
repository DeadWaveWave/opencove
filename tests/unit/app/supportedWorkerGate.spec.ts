// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import { createSupportedWorkerGate } from '../../../src/app/main/controlSurface/remote/supportedWorkerGate'
import type { OpenCoveAppError } from '../../../src/shared/errors/appError'
import { startWorkerOfVersion, type WorkerOfVersion } from '../../support/workerOfVersion'

let worker: WorkerOfVersion | undefined
afterEach(async () => {
  await worker?.close()
  worker = undefined
})

const refusalOf = async (check: Promise<void>): Promise<OpenCoveAppError> =>
  await check.then(
    () => {
      throw new Error('It was not refused.')
    },
    error => error as OpenCoveAppError,
  )

describe('the check before Home works with another Worker', () => {
  it.each([['0.5.3'], ['0.5.3-nightly.20261210.1'], [null]])(
    'refuses one that reports %s, and asks it nothing else',
    async version => {
      worker = await startWorkerOfVersion(version)
      const gate = createSupportedWorkerGate()
      const error = await refusalOf(gate({ name: 'buildbox', connection: worker.connection }))
      expect(error).toMatchObject({
        code: 'common.protocol_incompatible',
        details: { reason: 'worker_too_old', worker: 'buildbox' },
      })
      expect(worker.operations()).toEqual(['system.capabilities'])
    },
  )

  it('refuses one from before Workers could be asked', async () => {
    worker = await startWorkerOfVersion(null, { beforeCapabilities: true })
    const gate = createSupportedWorkerGate()
    const error = await refusalOf(gate({ name: 'buildbox', connection: worker.connection }))
    expect(error.details).toMatchObject({ reason: 'worker_too_old', workerVersion: null })
  })

  it.each([['0.6.0'], ['0.7.0'], ['9.0.0']])(
    'asks one that runs %s once a minute',
    async version => {
      worker = await startWorkerOfVersion(version)
      let now = 0
      const gate = createSupportedWorkerGate(() => now)
      const peer = { name: 'buildbox', connection: worker.connection }
      await Promise.all([gate(peer), gate(peer)])
      now = 59_999
      await gate(peer)
      expect(worker.asked).toHaveLength(1)
      now = 60_000
      await gate(peer)
      expect(worker.asked).toHaveLength(2)
    },
  )

  it('lets a Worker in as soon as it is updated', async () => {
    worker = await startWorkerOfVersion('0.5.3')
    const gate = createSupportedWorkerGate()
    const peer = { name: 'buildbox', connection: worker.connection }
    await refusalOf(gate(peer))
    worker.worker.appVersion = '0.8.0'
    await expect(gate(peer)).resolves.toBeUndefined()
  })

  it('does not go on with a Worker that cannot be asked', async () => {
    worker = await startWorkerOfVersion('0.7.0')
    const peer = { name: 'buildbox', connection: worker.connection, endpointId: 'endpoint-1' }
    const gate = createSupportedWorkerGate()
    worker.worker.answers = false
    expect(await refusalOf(gate(peer, { timeoutMs: 50 }))).toMatchObject({
      code: 'worker.unavailable',
      details: { reason: 'connection_failed', endpointId: 'endpoint-1' },
    })
    expect(
      await refusalOf(gate(peer, { timeoutMs: 50, timeoutCode: 'worker.request_timeout' })),
    ).toMatchObject({ code: 'worker.request_timeout', details: { reason: 'read_timeout' } })
  })

  it('does not end a check with the shorter time limit of another caller', async () => {
    worker = await startWorkerOfVersion('0.7.0')
    const peer = { name: 'buildbox', connection: worker.connection }
    const gate = createSupportedWorkerGate()
    worker.worker.answers = false
    const ping = refusalOf(gate(peer, { timeoutMs: 400 }))
    await expect.poll(() => worker!.asked.length, { interval: 5 }).toBe(1)
    worker.worker.answers = true
    const launch = gate(peer)
    expect(await ping).toMatchObject({ code: 'worker.unavailable' })
    await expect(launch).resolves.toBeUndefined()
  })

  it('says when nothing listens there', async () => {
    worker = await startWorkerOfVersion('0.7.0')
    await worker.close()
    const gate = createSupportedWorkerGate()
    expect(
      await refusalOf(gate({ name: 'buildbox', connection: worker.connection })),
    ).toMatchObject({ code: 'worker.unavailable', details: { reason: 'connection_refused' } })
  })
})
