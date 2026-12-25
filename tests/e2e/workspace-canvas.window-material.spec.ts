import { expect, test, type Page } from '@playwright/test'
import { clearAndSeedWorkspace, launchApp } from './workspace-canvas.helpers'
import { PIXEL_EFFECTS_ENABLED } from './workspace-canvas.pixel-effects.helpers'

/** How opaque the sidebar's glass over the pixel wall is, and the note's slab. */
async function readMaterials(window: Page) {
  return await window.evaluate(() => {
    // rgba(…, a), or `color(srgb … / a)` for color-mix(); opaque colours carry no alpha.
    const alpha = (selector: string) => {
      const background = getComputedStyle(document.querySelector(selector)!).backgroundColor
      const value = (/\/\s*([\d.]+)\s*\)$/.exec(background) ??
        /rgba\([^)]*,\s*([\d.]+)\s*\)$/.exec(background))?.[1]
      return value === undefined ? 1 : Number(value)
    }
    return {
      attribute: document.documentElement.dataset.coveTransparency,
      panel: alpha('[data-cove-part="sidebar"]'),
      window: alpha('.note-node'),
    }
  })
}

/** Whether a menu blurs what is behind it: opens the canvas menu and closes it again. */
async function isMenuBlurred(window: Page): Promise<boolean> {
  const pane = window.locator('.workspace-canvas .react-flow__pane')
  await pane.click({ button: 'right', position: { x: 640, y: 480 } })
  const menu = window.locator('.cove-surface[data-material="acrylic"]').first()
  await expect(menu).toBeVisible()
  const filter = await menu.evaluate(element => getComputedStyle(element).backdropFilter)
  await window.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  return filter !== 'none'
}

test('the panel material turns glass solid from Settings, the control center and the system', async () => {
  const { electronApp, window } = await launchApp()
  try {
    const session = await window.context().newCDPSession(window)
    const emulateSystem = (value: 'no-preference' | 'reduce') =>
      session.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-transparency', value }],
      })
    await emulateSystem('no-preference')
    await clearAndSeedWorkspace(
      window,
      [
        {
          id: 'reduce-transparency-note',
          title: 'Glass',
          position: { x: 120, y: 120 },
          width: 360,
          height: 240,
          kind: 'note',
          task: { text: 'Glass' },
        },
      ],
      { settings: { uiTheme: 'dark', ...PIXEL_EFFECTS_ENABLED } },
    )
    await expect(window.locator('html')).toHaveAttribute('data-cove-family', 'cove')
    await expect(window.locator('.note-node')).toHaveCount(1)

    const glass = await readMaterials(window)
    expect(glass.attribute).toBe('full')
    expect(glass.panel).toBeLessThan(1)
    // Windows are solid whatever the panels are made of.
    expect(glass.window).toBe(1)
    expect(await isMenuBlurred(window)).toBe(true)

    await window.getByTestId('app-header-settings').click()
    await window.getByTestId('settings-section-nav-appearance').click()
    const glassOption = window.getByTestId('settings-window-material-glass')
    const solidOption = window.getByTestId('settings-window-material-solid')
    await expect(glassOption).toBeChecked()
    await solidOption.check()
    await window.getByTestId('settings-panel-close').click()
    await expect
      .poll(() => readMaterials(window))
      .toEqual({ attribute: 'reduced', panel: 1, window: 1 })
    expect(await isMenuBlurred(window)).toBe(false)
    await expect
      .poll(async () =>
        window.evaluate(async () => {
          const raw = await window.opencoveApi.persistence.readWorkspaceStateRaw()
          return raw ? (JSON.parse(raw).settings?.windowMaterial ?? null) : null
        }),
      )
      .toBe('solid')

    // Choosing glass again brings the material back.
    await window.getByTestId('app-header-settings').click()
    await window.getByTestId('settings-section-nav-appearance').click()
    await expect(solidOption).toBeChecked()
    await glassOption.check()
    await window.getByTestId('settings-panel-close').click()
    await expect.poll(async () => (await readMaterials(window)).attribute).toBe('full')

    // While the system reduces transparency, panels are solid and glass is unavailable.
    await emulateSystem('reduce')
    await expect
      .poll(() => readMaterials(window))
      .toEqual({ attribute: 'reduced', panel: 1, window: 1 })
    expect(await isMenuBlurred(window)).toBe(false)
    await window.getByTestId('app-header-settings').click()
    await window.getByTestId('settings-section-nav-appearance').click()
    await expect(solidOption).toBeChecked()
    await expect(glassOption).toBeDisabled()
    await window.getByTestId('settings-panel-close').click()
    await emulateSystem('no-preference')
    await expect.poll(async () => (await readMaterials(window)).attribute).toBe('full')
  } finally {
    await electronApp.close()
  }
})
