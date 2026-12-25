// @vitest-environment node

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  resolveTitleBarOverlay,
  TRAFFIC_LIGHT_POSITION,
} from '../../../src/app/main/ipc/registerWindowChromeIpcHandlers'

vi.mock('electron', () => ({ BrowserWindow: {}, ipcMain: {} }))

const STYLES = resolve(__dirname, '../../../src/app/renderer/styles')
const BASE_STYLES = resolve(STYLES, 'base.css')
const OVERLAY_STYLES = resolve(STYLES, 'ui-overlays.css')
const TRAFFIC_LIGHT_HEIGHT_PX = 14

describe('window buttons in the app header', () => {
  const [, height] =
    /--cove-app-header-height: (\d+)px;/.exec(readFileSync(BASE_STYLES, 'utf8')) ?? []
  const headerHeight = Number(height)

  it('gives the Windows caption buttons the height of the header', () => {
    expect(resolveTitleBarOverlay('dark').height).toBe(headerHeight)
  })

  it('centres the macOS traffic lights in the header', () => {
    expect(TRAFFIC_LIGHT_POSITION.y + TRAFFIC_LIGHT_HEIGHT_PX / 2).toBe(headerHeight / 2)
  })
})

describe('the header that moves the window', () => {
  // A drag region takes every click inside it, whatever is drawn over it.
  it.each(['dialog', 'popover'])('leaves the clicks to a %s that lies over it', name => {
    const [, rule] =
      new RegExp(`^\\.cove-${name} \\{([^}]*)\\}`, 'm').exec(
        readFileSync(OVERLAY_STYLES, 'utf8'),
      ) ?? []
    expect(rule).toContain('-webkit-app-region: no-drag;')
  })
})
