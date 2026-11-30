import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { resolve } from 'node:path'

const mocks = vi.hoisted(() => ({
  directory: '',
  holders: 0,
  acquisitions: 0,
}))
vi.mock('electron', () => ({
  app: { getPath: () => mocks.directory, getAppPath: () => mocks.directory },
}))
vi.mock('../../../src/platform/process/workerOwnerLock', () => ({
  // A kernel lock: a second acquire while one is held is refused, whoever asks.
  acquireWorkerOwnerLock: () => {
    mocks.acquisitions += 1
    if (mocks.holders > 0) {
      return { status: 'busy' }
    }
    mocks.holders += 1
    return {
      status: 'acquired',
      release: () => {
        mocks.holders -= 1
      },
    }
  },
}))
vi.mock('../../../src/platform/process/workerProcessIdentity', () => ({
  inspectWorkerProcess: async () => 'unrelated',
  legacyWorkerBlocksAcquisition: async () => false,
}))

import { repairStaleLocalWorkerFiles } from '../../../src/app/main/worker/localWorkerManager'
import { withProfileOwnerLock } from '../../../src/app/main/worker/profileOwnerGate'

describe('main shares one in-process gate between offline writes and stale-file repair', () => {
  beforeEach(async () => {
    await mkdir(resolve('.codex-out/tmp'), { recursive: true })
    mocks.directory = await mkdtemp(resolve('.codex-out/tmp/gate-manager-'))
    mocks.holders = 0
    mocks.acquisitions = 0
  })
  afterEach(async () => {
    await rm(mocks.directory, { recursive: true, force: true })
  })

  it("repair issued during main's own offline write waits and returns safe, not external_owner", async () => {
    let finishWrite!: () => void
    const writeFinished = new Promise<void>(resolvePromise => {
      finishWrite = resolvePromise
    })
    const write = withProfileOwnerLock(mocks.directory, () => writeFinished)
    await vi.waitFor(() => expect(mocks.holders).toBe(1))

    const repair = repairStaleLocalWorkerFiles(mocks.directory, null)
    await new Promise(resolvePromise => setTimeout(resolvePromise, 20))
    // The repair has not asked the kernel yet: it is queued behind main's own write.
    expect(mocks.acquisitions).toBe(1)

    finishWrite()
    await write
    await expect(repair).resolves.toEqual({ status: 'safe' })
    expect(mocks.holders).toBe(0)
  })

  it("an offline write issued during main's own repair waits and then acquires", async () => {
    const repairs = repairStaleLocalWorkerFiles(mocks.directory, null)
    const write = withProfileOwnerLock(mocks.directory, async () => 'written')

    await expect(repairs).resolves.toEqual({ status: 'safe' })
    await expect(write).resolves.toEqual({ status: 'acquired', value: 'written' })
    expect(mocks.holders).toBe(0)
  })
})
