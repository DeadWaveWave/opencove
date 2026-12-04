// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { resolvePnpmCommand } from '../../../scripts/lib/pnpm-command.mjs'

const present = (...files: string[]) => {
  const set = new Set(files)
  return (path: string) => set.has(path)
}

describe('resolvePnpmCommand', () => {
  it('is plain pnpm outside Windows, whatever is on PATH', () => {
    expect(resolvePnpmCommand({ platform: 'linux', env: {}, exists: () => true })).toBe('pnpm')
    expect(resolvePnpmCommand({ platform: 'darwin', env: {}, exists: () => false })).toBe('pnpm')
  })

  it('prefers pnpm.exe on Windows when a PATH directory holds it', () => {
    const env = { Path: 'C:\\Windows;C:\\Users\\ci\\setup-pnpm' }
    const exists = present('C:\\Users\\ci\\setup-pnpm\\pnpm.exe')
    expect(resolvePnpmCommand({ platform: 'win32', env, exists })).toBe('pnpm.exe')
  })

  it('falls back to pnpm.cmd on Windows when only the npm shim exists', () => {
    const env = { Path: 'C:\\Windows;C:\\npm' }
    const exists = present('C:\\npm\\pnpm.cmd')
    expect(resolvePnpmCommand({ platform: 'win32', env, exists })).toBe('pnpm.cmd')
  })

  it('reads PATH under either spelling and ignores quotes and empty entries', () => {
    const exists = present('C:\\Program Files\\pnpm\\pnpm.exe')
    const env = { PATH: ';"C:\\Program Files\\pnpm";' }
    expect(resolvePnpmCommand({ platform: 'win32', env, exists })).toBe('pnpm.exe')
  })

  it('falls back to pnpm.cmd without a PATH', () => {
    expect(resolvePnpmCommand({ platform: 'win32', env: {}, exists: () => true })).toBe('pnpm.cmd')
  })
})
