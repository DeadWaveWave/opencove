import { attachFailureFrame, isE2EDiagnosticsEnabled } from './diagnostics'
import { expect, test, type Locator } from '@playwright/test'
import { getCollapsedNodeSize } from '../../src/contexts/workspace/domain/collapsedNodeGeometry'
import { launchApp, selectCoveOption } from './workspace-canvas.helpers'
import {
  EXPANSION_PEER,
  EXPANSION_TERMINAL,
  seedExpansionFixture,
} from './workspace-canvas.collapse-expansion.helpers'
import { openPixelAppearance } from './workspace-canvas.pixel-effects.helpers'
import { setZoom } from './workspace-canvas.far-view.helpers'
import {
  CARDS_PROJECT,
  createCardsRepo,
  seedCardsFixture,
} from './workspace-canvas.collapsed-cards.fixture'

const CARD = getCollapsedNodeSize()

const edge = (launch: Locator) =>
  launch.evaluate(element => getComputedStyle(element, '::after').boxShadow)
const opacity = (locator: Locator) =>
  locator.evaluate(element => Number.parseFloat(getComputedStyle(element).opacity))

test('collapsed cards keep hover, selection, toolbar and keyboard feedback in both appearances', async ({
  browserName: _browserName,
}, testInfo) => {
  const { electronApp, window } = await launchApp()
  try {
    await seedExpansionFixture(window)
    for (const id of [EXPANSION_TERMINAL, EXPANSION_PEER]) {
      const node = window.locator(`.react-flow__node[data-id="${id}"]`)
      await node.getByTestId('node-collapse').click()
      await expect(window.getByTestId(`collapsed-node-${id}`)).toBeVisible()
      await expect(node.locator('.cove-node-presentation')).not.toHaveAttribute(
        'data-cove-collapse-motion',
      )
      // The whole card is the hit area: the node, the card and its launch surface agree.
      await expect
        .poll(() =>
          node.evaluate(element => ({
            hit: (element as HTMLElement).offsetWidth,
            card: element.querySelector<HTMLElement>('.cove-collapsed-card')!.offsetWidth,
            launch: element.querySelector<HTMLElement>('.cove-collapsed-card__launch')!.offsetWidth,
          })),
        )
        .toEqual({ hit: CARD.width, card: CARD.width, launch: CARD.width })
    }

    const node = window.locator(`.react-flow__node[data-id="${EXPANSION_TERMINAL}"]`)
    const compact = window.getByTestId(`collapsed-node-${EXPANSION_TERMINAL}`)
    const launch = compact.getByTestId('node-expand')
    const toolbar = compact.getByRole('toolbar')
    const peerLaunch = window
      .getByTestId(`collapsed-node-${EXPANSION_PEER}`)
      .getByTestId('node-expand')
    for (const theme of ['dark', 'light'] as const) {
      if (theme === 'light') {
        await openPixelAppearance(window)
        await selectCoveOption(window, 'settings-ui-theme', theme)
        await window.locator('.settings-panel__close').click()
      }
      await expect(window.locator('html')).toHaveAttribute('data-cove-theme-id', theme)
      await expect(compact).toHaveAttribute('data-status', 'running')
      await expect(compact).toHaveAttribute('data-card-tone', 'shell')
      await expect(compact.locator('.cove-collapsed-card__title')).toHaveText('Live terminal')
      await expect(compact.locator('.cove-collapsed-card__status')).toHaveText('Running')
      await expect(compact.locator('.cove-collapsed-card__pile img')).toBeVisible()

      await window.mouse.move(1, 1)
      await expect(node).not.toHaveClass(/selected/)
      await expect(toolbar).toBeHidden()
      const resting = await edge(launch)
      if (process.env.CARD_SHOTS) {
        await window.screenshot({ path: `${process.env.CARD_SHOTS}/cards-rest-${theme}.png` })
      }
      await expect
        .poll(() => opacity(compact.locator('.cove-collapsed-card__hover-action')))
        .toBe(0)
      await launch.hover({ position: { x: 60, y: 40 } })
      await expect
        .poll(() => edge(launch), { message: 'Hover lifts the card edge' })
        .not.toBe(resting)
      await expect
        .poll(() => opacity(compact.locator('.cove-collapsed-card__hover-action')))
        .toBeGreaterThan(0)
      if (isE2EDiagnosticsEnabled()) {
        await testInfo.attach(`card-hover-${theme}`, {
          body: await window.screenshot(),
          contentType: 'image/png',
        })
      }

      // Selected alone, the card shows its toolbar; the outer selection frame stays invisible.
      await launch.click({ modifiers: ['Shift'] })
      await expect(node).toHaveClass(/selected/)
      await expect(launch).toHaveAttribute('aria-expanded', 'false')
      await window.mouse.move(1, 1)
      await expect(toolbar).toBeVisible()
      await expect
        .poll(() =>
          window
            .locator('.react-flow__nodesselection-rect')
            .evaluate(element => getComputedStyle(element).borderTopColor),
        )
        .toMatch(/rgba\(0, 0, 0, 0\)|transparent/)
      if (isE2EDiagnosticsEnabled()) {
        await testInfo.attach(`card-selected-${theme}`, {
          body: await window.screenshot(),
          contentType: 'image/png',
        })
      }
      await toolbar.getByRole('button', { name: 'More actions' }).click()
      await expect(window.getByTestId('workspace-node-close')).toBeVisible()
      await window.keyboard.press('Escape')
      await expect(window.getByTestId('workspace-node-close')).toBeHidden()
      // Two selected cards are a group: neither shows a toolbar.
      await peerLaunch.click({ modifiers: ['Shift'] })
      await expect(toolbar).toBeHidden()
      await peerLaunch.click({ modifiers: ['Shift'] })
      await launch.click({ modifiers: ['Shift'] })
      await expect(node).not.toHaveClass(/selected/)

      await window.keyboard.press('Tab')
      await launch.focus()
      await expect
        .poll(() => launch.evaluate(element => element.matches(':focus-visible')))
        .toBe(true)
      await expect
        .poll(() => edge(launch), { message: 'Keyboard focus rings the card' })
        .toMatch(/0px 0px 0px 2px inset/)
      await window.keyboard.press('Enter')
      await expect(compact).toBeHidden()
      await node.getByTestId('node-collapse').click()
      await expect(compact).toBeVisible()
      await expect(node.locator('.cove-node-presentation')).not.toHaveAttribute(
        'data-cove-collapse-motion',
      )
    }

    const note = window.locator(`.react-flow__node[data-id="${EXPANSION_PEER}"]`)
    await peerLaunch.click({ button: 'right' })
    await expect(window.getByTestId('workspace-node-close')).toHaveText('Close')
    await window.getByTestId('workspace-node-close').click()
    await window.getByTestId('workspace-node-delete-confirm').click()
    await expect(note).toHaveCount(0)
    await expect(compact).toBeVisible()
  } catch (error) {
    await attachFailureFrame(window, test.info())
    throw error
  } finally {
    await electronApp.close()
  }
})

test('every window kind collapses to its card, and only running cards move while motion is allowed', async ({
  browserName: _browserName,
}, testInfo) => {
  const fixture = await createCardsRepo()
  const { electronApp, window } = await launchApp()
  try {
    const ids = await seedCardsFixture(window, fixture.repo, 'dark')
    for (const id of ids) {
      const card = window.getByTestId(`collapsed-node-${id}`)
      await expect(card).toBeVisible()
      await expect(card).toHaveCSS('width', `${CARD.width}px`)
      await expect(card.locator('.cove-collapsed-card__title')).not.toBeEmpty()
      await expect(card.locator('.cove-collapsed-card__slot svg')).toBeVisible()
    }
    await expect(window.getByTestId('collapsed-node-card-folder')).toHaveAttribute(
      'data-card-tone',
      'neutral',
    )
    await expect(
      window.getByTestId('collapsed-node-card-task-done').locator('.cove-collapsed-card__title'),
    ).toHaveCSS('text-decoration-line', 'line-through')
    await expect(
      window.getByTestId('collapsed-node-card-website').locator('.cove-collapsed-card__meta'),
    ).toContainText('example.com')
    if (isE2EDiagnosticsEnabled() || process.env.CARD_SHOTS) {
      await window.locator('.react-flow__controls-fitview').click()
      await window.waitForTimeout(600)
      const body = await window.screenshot(
        process.env.CARD_SHOTS ? { path: `${process.env.CARD_SHOTS}/cards-dark.png` } : {},
      )
      await testInfo.attach('cards-dark', { body, contentType: 'image/png' })
    }

    // Zoomed out, cards simplify in bands: one title line, then only the glyph cell, then a dot.
    const note = window.getByTestId('collapsed-node-card-note')
    const bands = [
      { zoom: 0.45, lod: 'title', title: true, second: false, glyph: true },
      { zoom: 0.2, lod: 'glyph', title: false, second: false, glyph: true },
      { zoom: 0.12, lod: 'dot', title: false, second: false, glyph: false },
      { zoom: 1, lod: 'full', title: true, second: true, glyph: true },
    ] as const
    for (const band of bands) {
      await setZoom(window, band.zoom)
      await expect(window.locator('.workspace-canvas')).toHaveAttribute(
        'data-cove-card-lod',
        band.lod,
      )
      const visible = (locator: Locator, shown: boolean) =>
        shown ? expect(locator).toBeVisible() : expect(locator).toBeHidden()
      await visible(note.locator('.cove-collapsed-card__title'), band.title)
      await visible(note.locator('.cove-collapsed-card__second'), band.second)
      await visible(note.locator('.cove-collapsed-card__slot svg'), band.glyph)
      if (band.lod === 'title') {
        // The title draws at 12 screen pixels.
        await expect
          .poll(() =>
            note
              .locator('.cove-collapsed-card__title')
              .evaluate(element => element.getBoundingClientRect().height),
          )
          .toBeLessThan(18)
      }
      if (process.env.CARD_SHOTS) {
        await window.screenshot({ path: `${process.env.CARD_SHOTS}/cards-lod-${band.lod}.png` })
      }
    }

    // A doing task moves: its motion layer redraws in whole steps of the 2.4 s loop.
    const doing = window.getByTestId('collapsed-node-card-task-doing')
    const motion = doing.locator('canvas[data-card-motion="sweep"]')
    await expect(motion).toHaveCount(1)
    const frames = new Set<string>()
    for (let sample = 0; sample < 6; sample += 1) {
      frames.add(await motion.evaluate(canvas => (canvas as HTMLCanvasElement).toDataURL()))
      await window.waitForTimeout(170)
    }
    expect(frames.size).toBeGreaterThan(2)
    // Still cards have no motion layer at all, and reduced motion stills every card.
    await expect(window.getByTestId('collapsed-node-card-task-todo').locator('canvas')).toHaveCount(
      0,
    )
    await window.emulateMedia({ reducedMotion: 'reduce' })
    await expect(doing.locator('canvas')).toHaveCount(0)
    await expect(doing).not.toHaveAttribute('data-animated')
    await expect(doing.locator('.cove-collapsed-card__status')).toHaveText('Doing')
  } catch (error) {
    await attachFailureFrame(window, test.info())
    throw error
  } finally {
    await electronApp.close()
    await fixture.cleanup()
  }
})

test('cards that still sit on the old icon grid open apart, inside their Space, and stay put', async () => {
  const fixture = await createCardsRepo()
  const { electronApp, window } = await launchApp()
  const readLayout = () =>
    window.evaluate(async projectId => {
      const raw = await window.opencoveApi.persistence.readWorkspaceStateRaw()
      const workspace = (
        JSON.parse(raw!) as {
          workspaces: Array<{
            id: string
            nodes: Array<{ id: string; position: { x: number; y: number } }>
            spaces: Array<{ rect: { x: number; y: number; width: number; height: number } }>
          }>
        }
      ).workspaces.find(candidate => candidate.id === projectId)!
      return {
        nodes: workspace.nodes.map(({ id, position }) => ({ id, position })),
        rect: workspace.spaces[0]!.rect,
      }
    }, CARDS_PROJECT)
  try {
    const ids = await seedCardsFixture(window, fixture.repo, 'dark', 'legacy-icons')
    // The repair is written and flushed once; the persisted cards then sit apart in their Space.
    await expect
      .poll(async () => {
        const { nodes } = await readLayout()
        return nodes.some((a, index) =>
          nodes
            .slice(index + 1)
            .some(
              b =>
                Math.abs(a.position.x - b.position.x) < CARD.width &&
                Math.abs(a.position.y - b.position.y) < CARD.height,
            ),
        )
      })
      .toBe(false)
    const repaired = await readLayout()
    for (const { position } of repaired.nodes) {
      expect(position.x).toBeGreaterThanOrEqual(repaired.rect.x)
      expect(position.y).toBeGreaterThanOrEqual(repaired.rect.y)
      expect(position.x + CARD.width).toBeLessThanOrEqual(repaired.rect.x + repaired.rect.width)
      expect(position.y + CARD.height).toBeLessThanOrEqual(repaired.rect.y + repaired.rect.height)
    }
    const boxes = await Promise.all(
      ids.map(id => window.getByTestId(`collapsed-node-${id}`).boundingBox()),
    )
    for (const [index, a] of boxes.entries()) {
      for (const b of boxes.slice(index + 1)) {
        expect(
          a!.x < b!.x + b!.width - 1 &&
            a!.x + a!.width - 1 > b!.x &&
            a!.y < b!.y + b!.height - 1 &&
            a!.y + a!.height - 1 > b!.y,
        ).toBe(false)
      }
    }

    if (process.env.CARD_SHOTS) {
      // Piles draw after the cards appear; the picture waits for every one and its fade.
      await expect(window.locator('.cove-collapsed-card__pile img')).toHaveCount(ids.length)
      await window.waitForTimeout(300)
      await window.screenshot({ path: `${process.env.CARD_SHOTS}/cards-repaired.png` })
    }

    // Opening again finds nothing to repair: the layout is the one written the first time.
    await window.reload({ waitUntil: 'domcontentloaded' })
    await expect(window.getByTestId(`collapsed-node-${ids[0]}`)).toBeVisible()
    await window.waitForTimeout(400)
    expect(await readLayout()).toEqual(repaired)
  } finally {
    await electronApp.close()
    await fixture.cleanup()
  }
})
