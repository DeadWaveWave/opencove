import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Electron derives the Linux window association (CHROME_DESKTOP, desktop file name,
// StartupWMClass) from package.json "desktopName". Pin it to the executable name and have
// electron-builder name the desktop file after it, so a rename cannot split the association.
const root = resolve(import.meta.dirname, '../../..')
const packageJson = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  desktopName?: string
  build: { executableName?: string; linux?: { syncDesktopName?: boolean } }
}

describe('Linux desktop name', () => {
  it('desktopName is the executable name plus .desktop', () => {
    expect(packageJson.build.executableName).toBeTruthy()
    expect(packageJson.desktopName).toBe(`${packageJson.build.executableName}.desktop`)
  })

  it('electron-builder names the desktop file after desktopName', () => {
    expect(packageJson.build.linux?.syncDesktopName).toBe(true)
  })
})
