import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// No unit test mounts `AppShell`, so this is the mechanical guard that `App` starts the engine
// (without it nothing samples and the idle E2E still passes) and calls the commit probe the idle
// E2E counts with.
describe('AppShell diagnostics wiring', () => {
  const source = readFileSync(
    resolve(__dirname, '../../../src/app/renderer/shell/AppShell.tsx'),
    'utf8',
  )

  it('starts the diagnostics engine in App', () => {
    expect(source).toMatch(/^\s+useRendererDiagnosticsEngine\(\)$/m)
  })

  it('counts App commits with the canvas commit probe', () => {
    expect(source).toMatch(/^\s+useCanvasCommitProbe\('App'\)$/m)
  })
})
