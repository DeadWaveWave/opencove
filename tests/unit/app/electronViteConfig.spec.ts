import { describe, expect, it } from 'vitest'
import config, { desktopStartupCodeSplitting } from '../../../electron.vite.config'

type Target = { build?: { rolldownOptions?: { output?: Record<string, unknown> } } }
type Resolved = { main: Target; preload: Target; renderer: Target }

const resolved = (config as unknown as (env: { command: string; mode: string }) => Resolved)({
  command: 'build',
  mode: 'production',
})

type Group = {
  name: string
  test: (id: string) => boolean
  includeDependenciesRecursively?: boolean
}
const group = (name: string): Group => {
  const found = (desktopStartupCodeSplitting.groups as Group[]).find(item => item.name === name)
  if (!found) {
    throw new Error(`Missing group ${name}`)
  }
  return found
}

describe('electron.vite.config', () => {
  it('builds the renderer with the desktop startup chunk groups', () => {
    expect(resolved.renderer.build?.rolldownOptions?.output?.codeSplitting).toBe(
      desktopStartupCodeSplitting,
    )
  })

  it.each(['main', 'preload'] as const)('keeps "use strict" in %s output', target => {
    expect(resolved[target].build?.rolldownOptions?.output?.strict).toBe(true)
  })

  it('matches startup modules with Windows separators too', () => {
    expect(
      group('desktopApiInstallation').test(
        'C:\\work\\opencove\\src\\app\\renderer\\bootstrap\\desktopApiInstallation.ts',
      ),
    ).toBe(true)
    expect(
      group('desktopBridge').test(
        'C:\\work\\opencove\\src\\app\\renderer\\bootstrap\\installDesktopOpenCoveApi.ts',
      ),
    ).toBe(true)
    expect(group('desktopBridge').test('C:\\work\\src\\app\\renderer\\bootstrap\\other.ts')).toBe(
      false,
    )
  })

  it('keeps the installer alone in its chunk and matches the preload helper', () => {
    expect(group('modulePreload').test('\0vite/preload-helper.js')).toBe(true)
    expect(group('modulePreload').includeDependenciesRecursively).toBe(false)
    expect(group('desktopApiInstallation').includeDependenciesRecursively).toBe(false)
  })
})
