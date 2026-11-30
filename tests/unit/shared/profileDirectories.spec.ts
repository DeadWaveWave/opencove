import path from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  knownProfileDirectories,
  resolveAppDataDirectory,
  resolveDefaultProfileDirectory,
} from '../../../src/shared/runtime/profileDirectories'

describe('resolveAppDataDirectory', () => {
  it.each([
    ['darwin', {}, '/Users/me', '/Users/me/Library/Application Support'],
    ['linux', {}, '/home/me', '/home/me/.config'],
    ['linux', { XDG_CONFIG_HOME: '/xdg' }, '/home/me', '/xdg'],
    [
      'win32',
      { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' },
      'C:\\Users\\me',
      'C:\\Users\\me\\AppData\\Roaming',
    ],
    ['win32', {}, 'C:\\Users\\me', 'C:\\Users\\me\\AppData\\Roaming'],
  ] as const)('%s %j', (platform, env, home, expected) => {
    expect(resolveAppDataDirectory(platform, env, home)).toBe(expected)
  })

  it('ignores XDG_CONFIG_HOME outside Linux-style platforms', () => {
    expect(resolveAppDataDirectory('darwin', { XDG_CONFIG_HOME: '/xdg' }, '/Users/me')).toBe(
      '/Users/me/Library/Application Support',
    )
  })
})

describe('resolveDefaultProfileDirectory', () => {
  const appData = '/data'
  const stable = path.join(appData, 'opencove')
  const dev = path.join(appData, 'opencove-dev')

  it('always resolves the stable channel to opencove, whatever the dev environment says', () => {
    for (const env of [
      {},
      { OPENCOVE_DEV_USER_DATA_DIR: '/custom' },
      { OPENCOVE_DEV_USE_SHARED_USER_DATA: '1' },
    ]) {
      expect(
        resolveDefaultProfileDirectory({ channel: 'stable', appDataDirectory: appData, env }),
      ).toBe(stable)
    }
  })

  it('resolves the dev channel to opencove-dev by default', () => {
    expect(
      resolveDefaultProfileDirectory({ channel: 'dev', appDataDirectory: appData, env: {} }),
    ).toBe(dev)
  })

  it.each([
    ['1', stable],
    ['true', stable],
    ['TRUE', stable],
    ['0', dev],
    ['false', dev],
    ['', dev],
  ])('dev with OPENCOVE_DEV_USE_SHARED_USER_DATA=%j', (value, expected) => {
    expect(
      resolveDefaultProfileDirectory({
        channel: 'dev',
        appDataDirectory: appData,
        env: { OPENCOVE_DEV_USE_SHARED_USER_DATA: value },
      }),
    ).toBe(expected)
  })

  it('honours OPENCOVE_DEV_USER_DATA_DIR when the shared-profile switch is off', () => {
    expect(
      resolveDefaultProfileDirectory({
        channel: 'dev',
        appDataDirectory: appData,
        env: { OPENCOVE_DEV_USER_DATA_DIR: '/custom/dev' },
      }),
    ).toBe(path.resolve('/custom/dev'))
  })

  it('keeps the shared-profile switch ahead of OPENCOVE_DEV_USER_DATA_DIR, as Desktop always did', () => {
    expect(
      resolveDefaultProfileDirectory({
        channel: 'dev',
        appDataDirectory: appData,
        env: { OPENCOVE_DEV_USER_DATA_DIR: '/custom/dev', OPENCOVE_DEV_USE_SHARED_USER_DATA: '1' },
      }),
    ).toBe(stable)
  })

  it('lists both known profiles, stable first', () => {
    expect(knownProfileDirectories(appData)).toEqual([stable, dev])
  })
})
