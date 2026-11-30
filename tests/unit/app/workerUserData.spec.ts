import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { resolveWorkerUserDataDir } from '../../../src/app/worker/userData'

describe('resolveWorkerUserDataDir', () => {
  const dirs: string[] = []
  afterEach(async () => {
    vi.unstubAllEnvs()
    await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
  })

  it('requires an explicit profile', () => {
    vi.stubEnv('OPENCOVE_USER_DATA_DIR', '')
    expect(() => resolveWorkerUserDataDir()).toThrow(
      '--user-data or OPENCOVE_USER_DATA_DIR is required.',
    )
  })

  it('resolves the environment profile', () => {
    vi.stubEnv('OPENCOVE_USER_DATA_DIR', 'relative/profile')
    expect(resolveWorkerUserDataDir()).toBe(path.resolve('relative/profile'))
  })

  it('never picks an existing opencove-dev directory implicitly', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'opencove-worker-userdata-'))
    dirs.push(home)
    await mkdir(path.join(home, 'opencove-dev'), { recursive: true })
    vi.stubEnv('OPENCOVE_USER_DATA_DIR', '')
    vi.stubEnv('XDG_CONFIG_HOME', home)
    vi.stubEnv('APPDATA', home)
    vi.stubEnv('HOME', home)
    expect(() => resolveWorkerUserDataDir()).toThrow()
  })
})
