import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Electron 44 dropped macOS 12 (docs/breaking-changes.md, 44.0): macOS 13 (Ventura) or later is
// required. The installer must refuse cleanly on older systems, and the READMEs must say so.
const root = resolve(import.meta.dirname, '../../..')
const packageJson = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  build: { mac?: { minimumSystemVersion?: string } }
}

describe('macOS minimum system version', () => {
  it('electron-builder sets LSMinimumSystemVersion to macOS 13', () => {
    expect(packageJson.build.mac?.minimumSystemVersion).toBe('13.0')
  })

  it.each(['README.md', 'README_ZH.md'])('%s states the requirement', name => {
    expect(readFileSync(resolve(root, name), 'utf8')).toMatch(/macOS 13/)
  })
})
