import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import path from 'node:path'

const electron = vi.hoisted(() => ({
  isPackaged: false as boolean,
  setPath: vi.fn(),
  paths: new Map<string, string>(),
}))

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return electron.isPackaged
    },
    getPath: (name: string) =>
      name === 'appData' ? '/data' : (electron.paths.get(name) ?? '/data/opencove'),
    setPath: (name: string, value: string) => {
      electron.paths.set(name, value)
      electron.setPath(name, value)
    },
    commandLine: { appendSwitch: vi.fn(), getSwitchValue: vi.fn(() => '') },
  },
}))

// Characterization of Desktop's rule before it moved to the shared function: green on the base.
const rows: Array<[Record<string, string>, string]> = [
  [{}, '/data/opencove-dev'],
  [{ OPENCOVE_DEV_USE_SHARED_USER_DATA: '1' }, '/data/opencove'],
  [{ OPENCOVE_DEV_USE_SHARED_USER_DATA: 'true' }, '/data/opencove'],
  [{ OPENCOVE_DEV_USE_SHARED_USER_DATA: '0' }, '/data/opencove-dev'],
  [{ OPENCOVE_DEV_USER_DATA_DIR: '/custom/dev' }, path.resolve('/custom/dev')],
  [{ OPENCOVE_DEV_USER_DATA_DIR: 'relative/dev' }, path.resolve('relative/dev')],
  [
    { OPENCOVE_DEV_USER_DATA_DIR: '/custom/dev', OPENCOVE_DEV_USE_SHARED_USER_DATA: '1' },
    '/data/opencove',
  ],
]

describe('configureAppUserDataPath uses the shared default-profile rule', () => {
  beforeEach(() => {
    vi.resetModules()
    electron.setPath.mockReset()
    electron.paths.clear()
    vi.stubEnv('NODE_ENV', 'production')
    for (const key of ['OPENCOVE_DEV_USE_SHARED_USER_DATA', 'OPENCOVE_DEV_USER_DATA_DIR']) {
      vi.stubEnv(key, '')
    }
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each(rows)('dev checkout %j', async (row, expected) => {
    electron.isPackaged = false
    for (const [key, value] of Object.entries(row)) {
      vi.stubEnv(key, value)
    }
    const { configureAppUserDataPath } = await import('../../../src/app/main/appRuntimeConfig')
    configureAppUserDataPath()
    expect(electron.setPath).toHaveBeenLastCalledWith('userData', expected)
  })

  it.each(rows)('packaged app %j', async row => {
    electron.isPackaged = true
    for (const [key, value] of Object.entries(row)) {
      vi.stubEnv(key, value)
    }
    const { configureAppUserDataPath } = await import('../../../src/app/main/appRuntimeConfig')
    configureAppUserDataPath()
    expect(electron.setPath).toHaveBeenLastCalledWith('userData', '/data/opencove')
  })

  it('treats the shared-user-data argv flags like the environment switch', async () => {
    electron.isPackaged = false
    const argv = process.argv
    process.argv = [...argv, '--shared-user-data']
    try {
      const { configureAppUserDataPath } = await import('../../../src/app/main/appRuntimeConfig')
      configureAppUserDataPath()
    } finally {
      process.argv = argv
    }
    expect(electron.setPath).toHaveBeenLastCalledWith('userData', '/data/opencove')
  })
})
