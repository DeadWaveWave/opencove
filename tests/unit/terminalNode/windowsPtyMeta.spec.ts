import os from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveRuntimeWindowsPty } from '../../../src/platform/terminal/presentation/runtimeWindowsPty'
import { parseWindowsPtyMeta } from '../../../src/shared/terminal/windowsPtyMeta'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('parseWindowsPtyMeta', () => {
  it.each([
    ['win32', '10.0.26200', { backend: 'conpty', buildNumber: 26200 }],
    ['win32', '10.0.19045', { backend: 'conpty', buildNumber: 19045 }],
    ['linux', '10.0.26200', null],
    ['win32', '', null],
    ['win32', '10.0', null],
    ['win32', '10.0.0', null],
    ['win32', '10.0.x', null],
  ])('%s %s', (platform, systemVersion, expected) => {
    expect(parseWindowsPtyMeta({ platform, systemVersion })).toEqual(expected)
  })
})

describe('resolveRuntimeWindowsPty', () => {
  it('is null off Windows', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')

    expect(resolveRuntimeWindowsPty()).toBeNull()
  })

  it('reads the build number Electron reports', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    vi.stubGlobal(
      'process',
      Object.assign(Object.create(process), { getSystemVersion: () => '10.0.26200' }),
    )

    expect(resolveRuntimeWindowsPty()).toEqual({ backend: 'conpty', buildNumber: 26200 })
  })

  it('reads the build number from the OS in a plain Node worker', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    vi.stubGlobal('process', Object.assign(Object.create(process), { getSystemVersion: undefined }))
    vi.spyOn(os, 'release').mockReturnValue('10.0.22631')

    expect(resolveRuntimeWindowsPty()).toEqual({ backend: 'conpty', buildNumber: 22631 })
  })
})
