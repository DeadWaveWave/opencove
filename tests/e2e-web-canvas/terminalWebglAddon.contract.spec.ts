import { expect, test } from '@playwright/test'
import {
  deviceScaleFactor,
  openWebglAddonPage,
  webglAddonBuilds,
} from './terminalWebglAddon.helpers'

// The addon is patched third-party JavaScript: no type, no Vitest environment and no Linux Electron
// journey can see what it gives the GPU. This runs both shipped builds in a real WebGL2 context.
// `deviceScaleFactor` emulation would report the observed canvas size at scale 1.
test.use({
  viewport: null,
  launchOptions: {
    args: [
      '--enable-unsafe-swiftshader',
      `--force-device-scale-factor=${deviceScaleFactor}`,
      '--window-size=1300,1300',
    ],
  },
})
test.skip(({ browserName }) => browserName !== 'chromium', 'The desktop app renders with Chromium')

for (const build of webglAddonBuilds) {
  test.describe(`patched WebGL addon, ${build}`, () => {
    test.beforeEach(async ({ page }) => openWebglAddonPage(page, build))

    test('a raster-scaled canvas is as large as its cells and its viewport', async ({ page }) => {
      const states = await page.evaluate(async () => {
        const fixture = window.webglFixture
        const results = []
        for (const [index, rasterScale] of [1.25, 1.5, 1.75, 2].entries()) {
          // Created zoomed in, zoomed later, and resized: each path sizes the canvas anew. With two
          // letter spacings, whatever the font, half the cells do not scale to whole pixels.
          fixture.addTerminal(121, 11, {
            rasterScale: index === 0 ? rasterScale : 1,
            letterSpacing: index % 2,
          })
          for (const step of ['zoomed', 'taller', 'narrower']) {
            if (step === 'zoomed') {
              fixture.addon(index).setRasterScale(rasterScale)
            } else {
              fixture.terminal(index).resize(step === 'taller' ? 121 : 97, 13)
            }
            const observed = await fixture.canvasObserved(index)
            results.push({ rasterScale, step, observed, ...fixture.geometry(index) })
          }
        }
        return results
      })

      expect(states).toHaveLength(12)
      for (const { canvas, viewport, cells, ...state } of states) {
        const label = JSON.stringify(state)
        expect({ canvas, viewport }, label).toEqual({ canvas: cells, viewport: cells })
      }
      // Without this the equality could hold by luck: the observed size is not a size to copy.
      expect(
        states.filter(({ observed, rasterScale, cells }) =>
          observed.some((size, axis) => Math.round(size * rasterScale) !== cells[axis]),
        ).length,
      ).toBeGreaterThanOrEqual(6)
    })
  })
}
