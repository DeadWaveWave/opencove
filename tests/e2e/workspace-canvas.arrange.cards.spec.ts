import { expect, test, type Page } from '@playwright/test'
import { launchApp } from './workspace-canvas.helpers'
import {
  CARDS_PROJECT,
  createCardsRepo,
  seedCardsFixture,
} from './workspace-canvas.collapsed-cards.fixture'

const CARD = { width: 252, height: 80 }
const GAP = 12
const PADDING = 24

interface Frame {
  x: number
  y: number
  width: number
  height: number
}

function readLayout(window: Page) {
  return window.evaluate(async projectId => {
    const raw = await window.opencoveApi.persistence.readWorkspaceStateRaw()
    const workspace = (
      JSON.parse(raw!) as {
        workspaces: Array<{
          id: string
          nodes: Array<{
            id: string
            position: { x: number; y: number }
            width: number
            height: number
          }>
          spaces: Array<{ rect: { x: number; y: number; width: number; height: number } }>
        }>
      }
    ).workspaces.find(candidate => candidate.id === projectId)!
    return {
      nodes: Object.fromEntries(
        workspace.nodes.map(({ id, position, width, height }) => [
          id,
          { ...position, width, height },
        ]),
      ),
      rect: workspace.spaces[0]!.rect,
    }
  }, CARDS_PROJECT)
}

test('arranging a canvas of collapsed cards lays them out as one block and fits their Space to it', async () => {
  const fixture = await createCardsRepo()
  const { electronApp, window } = await launchApp()
  try {
    const ids = await seedCardsFixture(window, fixture.repo, 'dark')
    const before = await readLayout(window)

    // From the pane menu, away from the Space.
    const pane = window.locator('.workspace-canvas .react-flow__pane')
    const box = (await pane.boundingBox())!
    await pane.evaluate(
      (element, point) =>
        element.dispatchEvent(
          new MouseEvent('contextmenu', {
            button: 2,
            clientX: point.x,
            clientY: point.y,
            bubbles: true,
            cancelable: true,
          }),
        ),
      { x: box.x + box.width - 40, y: box.y + box.height - 40 },
    )
    // Arrange everything: choosing the scope arranges at once.
    await window.getByTestId('workspace-context-arrange-by').click()
    await window.getByTestId('workspace-context-arrange-scope-all').click()
    await expect.poll(async () => (await readLayout(window)).rect.width).not.toBe(before.rect.width)

    const after = await readLayout(window)
    const frames = ids.map(id => after.nodes[id]!)
    // Eleven cards and no open window: rows of four, a canonical gutter apart.
    const origin = { x: Math.min(...frames.map(f => f.x)), y: Math.min(...frames.map(f => f.y)) }
    const cells = frames.map(frame => ({
      column: (frame.x - origin.x) / (CARD.width + GAP),
      row: (frame.y - origin.y) / (CARD.height + GAP),
    }))
    for (const cell of cells) {
      expect(Number.isInteger(cell.column) && Number.isInteger(cell.row)).toBe(true)
      expect(cell.column).toBeLessThan(4)
      expect(cell.row).toBeLessThan(3)
    }
    expect(new Set(cells.map(cell => `${cell.column},${cell.row}`)).size).toBe(ids.length)
    // The card that needs a look leads (the task the AI finished), then the one in progress, then
    // the rest in reading order (a live shell is connected, not busy); the done task closes it.
    const at = (id: string) => cells[ids.indexOf(id)]!
    expect(at('card-task-review')).toEqual({ column: 0, row: 0 })
    expect(at('card-task-doing')).toEqual({ column: 1, row: 0 })
    expect(at('card-terminal')).toEqual({ column: 2, row: 0 })
    expect(at('card-task-done')).toEqual({ column: 2, row: 2 })
    // The Space holds the block and nothing more; every window keeps its size.
    expect(after.rect).toEqual({
      x: origin.x - PADDING,
      y: origin.y - PADDING,
      width: 4 * CARD.width + 3 * GAP + 2 * PADDING,
      height: 3 * CARD.height + 2 * GAP + 2 * PADDING,
    })
    for (const id of ids) {
      expect(after.nodes[id]).toMatchObject({
        width: before.nodes[id]!.width,
        height: before.nodes[id]!.height,
      })
    }

    // On screen: no two cards overlap, and each sits inside the Space.
    const drawn = await Promise.all(
      ids.map(async id => (await window.getByTestId(`collapsed-node-${id}`).boundingBox())!),
    )
    const space = (await window.locator('.workspace-space-region').first().boundingBox())!
    drawn.forEach((frame: Frame, index) => {
      expect(frame.x).toBeGreaterThanOrEqual(space.x - 1)
      expect(frame.x + frame.width).toBeLessThanOrEqual(space.x + space.width + 1)
      for (const other of drawn.slice(index + 1)) {
        expect(
          frame.x < other.x + other.width - 1 &&
            other.x < frame.x + frame.width - 1 &&
            frame.y < other.y + other.height - 1 &&
            other.y < frame.y + frame.height - 1,
        ).toBe(false)
      }
    })

    if (process.env.CARD_SHOTS) {
      // The menu stays open after a scope is chosen; the first Escape leaves the submenu.
      await window.keyboard.press('Escape')
      await window.keyboard.press('Escape')
      await expect(window.locator('.workspace-context-menu')).toHaveCount(0)
      await expect(window.locator('.cove-collapsed-card__pile img')).toHaveCount(ids.length)
      await window.waitForTimeout(400)
      await window.screenshot({ path: `${process.env.CARD_SHOTS}/arrange-cards.png` })
    }

    // Opening again moves nothing: the arranged block is a layout the overlap repair keeps.
    await window.reload({ waitUntil: 'domcontentloaded' })
    await expect(window.getByTestId(`collapsed-node-${ids[0]}`)).toBeVisible()
    await window.waitForTimeout(400)
    expect(await readLayout(window)).toEqual(after)
  } finally {
    await electronApp.close()
    await fixture.cleanup()
  }
})
