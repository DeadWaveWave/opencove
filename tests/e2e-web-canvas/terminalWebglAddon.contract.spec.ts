import { expect, test } from '@playwright/test'
import { resolveChromiumLaunchOptions } from '../e2e/headless-chromium'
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
    ...resolveChromiumLaunchOptions(),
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
        const results: ({ rasterScale: number; step: string; observed: number[] } & ReturnType<
          typeof fixture.geometry
        >)[] = []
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

    test('a terminal keeps only the textures of its current atlas', async ({ page }) => {
      const result = await page.evaluate(async () => {
        const fixture = window.webglFixture
        fixture.addTerminal(80, 12)
        fixture.addTerminal(80, 12)
        const read = () =>
          [0, 1].map(index => ({
            pages: fixture.pageSizes(index),
            pageMegabytes: fixture.pageMegabytes(index),
            textures: fixture.textures(index),
          }))
        // Until four pages became one, which leaves slots without a page.
        for (let seed = 0; Math.max(...fixture.pageSizes(0)) === 512; seed += 1) {
          await fixture.writeScreen(0, seed)
          await fixture.writeScreen(1, seed)
        }
        const merged = read()
        for (const index of [0, 1]) {
          await fixture.write(index, '\x1b[2J\x1b[Hzoomed')
        }
        for (const index of [0, 1]) {
          fixture.addon(index).setRasterScale(1.25)
        }
        // An off-screen terminal draws no frame that could let go of the old pages later.
        const switched = [0, 1].map(index => fixture.textures(index).sizes)
        await fixture.frames(3)
        return { merged, switched, zoomed: read() }
      })

      expect(result.switched).toEqual([[], []])
      expect(result.zoomed[0]!.pages).toEqual([512])
      expect(result.merged[0]!.pages.length).toBeLessThan(5)
      for (const state of ['zoomed', 'merged'] as const) {
        for (const { pages, pageMegabytes, textures } of result[state]) {
          expect(textures, state).toEqual({ sizes: pages, megabytes: pageMegabytes })
        }
      }
    })

    test('a page merge costs each terminal one full rebuild', async ({ page }) => {
      const result = await page.evaluate(async () => {
        const fixture = window.webglFixture
        fixture.addTerminal(80, 12)
        fixture.addTerminal(80, 12)
        await fixture.writeScreen(1, 0)
        const sibling = fixture.recordFullRebuilds(1)
        for (let seed = 1; Math.max(...fixture.pageSizes(0)) === 512; seed += 1) {
          await fixture.writeScreen(0, seed)
        }
        const own = fixture.recordFullRebuilds(0)
        for (let frame = 0; frame < 3; frame += 1) {
          fixture.terminal(0).refresh(5, 5)
          fixture.terminal(1).refresh(5, 5)
          await fixture.frames(2)
        }
        return { own, sibling }
      })

      expect(result).toEqual({ own: [false, false, false], sibling: [true, false, false] })
    })

    test('clearing the shared atlas leaves a sibling terminal as it was', async ({ page }) => {
      const differences = await page.evaluate(async () => {
        const fixture = window.webglFixture
        fixture.addTerminal(80, 12)
        fixture.addTerminal(80, 12)
        await fixture.writeScreen(0, 1)
        await fixture.writeScreen(1, 2)
        const before = fixture.pixels(1)
        fixture.addon(0).clearTextureAtlas()
        await fixture.frames(2)
        fixture.terminal(1).refresh(5, 5)
        await fixture.frames(2)
        return fixture.differences(before, fixture.pixels(1))
      })

      expect(differences).toBe(0)
    })

    test('a frame that merges pages draws every glyph in its place', async ({ page }) => {
      const result = await page.evaluate(async () => {
        const fixture = window.webglFixture
        fixture.addTerminal(80, 12)
        const { frames } = await fixture.playScreens(0, 12)
        return {
          largestPage: Math.max(...fixture.pageSizes(0)),
          differences: await fixture.differencesFromNewAtlas(0, frames),
        }
      })

      expect(result.largestPage).toBeGreaterThan(512)
      expect(result.differences).toEqual(Array.from({ length: 12 }, () => 0))
    })

    test('the page of an oversized glyph does not count against the budget', async ({ page }) => {
      const result = await page.evaluate(async () => {
        const fixture = window.webglFixture
        fixture.addTerminal(80, 12)
        // As a ligature font does with a long row of one character.
        fixture.terminal(0).registerCharacterJoiner(text => (text.startsWith('=') ? [[0, 60]] : []))
        await fixture.write(0, '='.repeat(60))
        const pages = fixture.pageSizes(0)
        const limits = Object.getPrototypeOf(fixture.atlas(0)) as ReturnType<typeof fixture.atlas>
        limits._pagePixelBudget = () => 2 ** 20
        const rebuilds = fixture.recordFullRebuilds(0)
        for (let frame = 0; frame < 3; frame += 1) {
          fixture.terminal(0).refresh(5, 5)
          await fixture.frames(2)
        }
        return { pages, rebuilds }
      })

      // It has four times the pixels of this budget, and another one would be just as large: every
      // frame would start the atlas again.
      expect(result).toEqual({ pages: [512, 2048], rebuilds: [false, false, false] })
    })

    test('an atlas over its budget starts again, at most once per interval', async ({ page }) => {
      const result = await page.evaluate(async () => {
        const fixture = window.webglFixture
        fixture.addTerminal(80, 12)
        fixture.addTerminal(80, 12)
        await fixture.writeScreen(1, 100)
        const sibling = fixture.pixels(1)
        // The atlas prototype holds the limits; the shipped ones need minutes of coloured output.
        const limits = Object.getPrototypeOf(fixture.atlas(0)) as ReturnType<typeof fixture.atlas>
        const shipped = {
          budgetMegabytes: (fixture.atlas(0)._pagePixelBudget() * 4) / 2 ** 20,
          intervalMs: fixture.atlas(0)._evictionIntervalMs(),
        }
        limits._pagePixelBudget = () => 2 ** 20
        limits._evictionIntervalMs = () => 0
        const { frames, pageMegabytes } = await fixture.playScreens(0, 12)
        fixture.terminal(1).refresh(5, 5)
        await fixture.frames(2)
        const siblingDifferences = fixture.differences(sibling, fixture.pixels(1))
        const differences = await fixture.differencesFromNewAtlas(0, frames)
        limits._evictionIntervalMs = () => 3_600_000
        return {
          shipped,
          pageMegabytes,
          siblingDifferences,
          differences,
          withinInterval: (await fixture.playScreens(0, 16)).pageMegabytes,
        }
      })

      expect(result.shipped).toEqual({ budgetMegabytes: 32, intervalMs: 10_000 })
      // 4 MiB of pages, and the glyphs that one more screen adds before the next frame can evict.
      const screen = 3
      expect(Math.max(...result.pageMegabytes)).toBeLessThanOrEqual(4 + screen)
      expect(result.siblingDifferences).toBe(0)
      expect(result.differences).toEqual(Array.from({ length: 12 }, () => 0))
      // The glyphs on screen may need more than the budget: the interval keeps that from thrashing,
      // up to four times the budget, which no screen needs.
      expect(Math.max(...result.withinInterval)).toBeGreaterThan(4 + screen)
      expect(Math.max(...result.withinInterval)).toBeLessThanOrEqual(4 * 4 + screen)
    })
  })
}
