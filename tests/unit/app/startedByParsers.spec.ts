import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { parseWorkerReadyPayload } from '../../../src/app/main/worker/workerReadyPayload'
import { resolveControlSurfaceConnectionInfoFromUserData } from '../../../src/app/main/controlSurface/remote/resolveControlSurfaceConnectionInfo'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

const base = {
  version: 1,
  pid: process.pid,
  hostname: '127.0.0.1',
  port: 4567,
  token: 'token',
  createdAt: '2026-01-01T00:00:00.000Z',
}

describe('startedBy parsers keep the managed label', () => {
  it('parseWorkerReadyPayload keeps managed and drops unknown labels', () => {
    expect(parseWorkerReadyPayload({ ...base, startedBy: 'managed' })?.startedBy).toBe('managed')
    expect(parseWorkerReadyPayload({ ...base, startedBy: 'other' })).not.toHaveProperty('startedBy')
  })

  it('resolveControlSurfaceConnectionInfoFromUserData keeps managed', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'opencove-started-by-'))
    tempDirs.push(dir)
    await writeFile(
      join(dir, 'worker-control-surface.json'),
      JSON.stringify({ ...base, startedBy: 'managed' }),
    )
    const info = await resolveControlSurfaceConnectionInfoFromUserData({
      userDataPath: dir,
      fileName: 'worker-control-surface.json',
    })
    expect(info?.startedBy).toBe('managed')
  })
})
