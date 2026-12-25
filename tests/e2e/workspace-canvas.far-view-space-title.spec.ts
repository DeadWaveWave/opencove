import { expect, test, type Page } from '@playwright/test'
import { clearAndSeedWorkspace, launchApp, testWorkspacePath } from './workspace-canvas.helpers'
import { lodOf, setZoom } from './workspace-canvas.far-view.helpers'

/** How far the Space's centre sits from the canvas centre, in screen px. */
async function offCentre(window: Page, spaceId: string): Promise<number> {
  return await window.getByTestId(`workspace-space-region-${spaceId}`).evaluate(region => {
    const canvas = region.closest('.workspace-canvas')!.getBoundingClientRect()
    const rect = region.getBoundingClientRect()
    return Math.hypot(
      rect.left + rect.width / 2 - (canvas.left + canvas.width / 2),
      rect.top + rect.height / 2 - (canvas.top + canvas.height / 2),
    )
  })
}

interface Box {
  left: number
  right: number
  top: number
  bottom: number
}

/** Every caption and Space frame on screen, by Space id. */
async function readCaptions(window: Page) {
  return await window.evaluate(() => {
    const box = (element: Element) => {
      const rect = element.getBoundingClientRect()
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
    }
    const prefix = 'workspace-space-label-'
    return [...document.querySelectorAll<HTMLElement>(`[data-testid^="${prefix}"]`)].map(label => {
      const id = label.dataset.testid!.slice(prefix.length)
      const name = label.querySelector<HTMLElement>('.cove-button__content')!
      return {
        id,
        label: box(label.closest('.workspace-space-caption__row')!),
        frame: box(document.querySelector(`[data-testid="workspace-space-region-${id}"]`)!),
        truncated: name.scrollWidth > name.clientWidth + 1,
      }
    })
  })
}

const overlaps = (a: Box, b: Box) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5

test.describe('Workspace Canvas - Space names by level of detail', () => {
  test('far away a name only flies to its Space and never covers another; up close the title renames it', async () => {
    const { electronApp, window } = await launchApp()
    const columns = 3
    const width = 800
    const height = 520
    const gap = 50
    const names = [
      'Browser tasks and automation',
      'Plugins and developer tooling',
      'Ops',
      'Workspace interaction details',
      'Notes',
      'Agents and their sessions',
    ]
    const TARGET = 'dense-5'

    try {
      const spaces = names.map((name, index) => {
        const x = (index % columns) * (width + gap)
        const y = Math.floor(index / columns) * (height + gap)
        return {
          id: `dense-${index}`,
          name,
          directoryPath: testWorkspacePath,
          nodeIds: [`dense-${index}-note`],
          rect: { x, y, width, height },
        }
      })
      await clearAndSeedWorkspace(
        window,
        spaces.map(space => ({
          id: `${space.id}-note`,
          title: `${space.name} note`,
          position: { x: space.rect.x + 24, y: space.rect.y + 24 },
          width: 320,
          height: 220,
          kind: 'note' as const,
          task: { text: space.name },
        })),
        { spaces },
      )

      await setZoom(window, 0.23)
      await expect.poll(() => lodOf(window)).toBe('far')
      await expect(window.getByTestId(`workspace-space-label-${TARGET}`)).toBeVisible()
      const layout = await readCaptions(window)
      expect(layout.map(entry => entry.id).sort()).toEqual(spaces.map(space => space.id).sort())
      const evidence = JSON.stringify(layout)

      for (const entry of layout) {
        // Never wider than its own Space, but for the padding its square needs to line up.
        expect(entry.label.left, `${entry.id} left: ${evidence}`).toBeGreaterThanOrEqual(
          entry.frame.left - 4.5,
        )
        expect(entry.label.right, `${entry.id} right: ${evidence}`).toBeLessThanOrEqual(
          entry.frame.right + 0.5,
        )
        for (const other of layout) {
          if (other.id === entry.id) {
            continue
          }
          expect(overlaps(entry.label, other.label), `${entry.id}/${other.id}: ${evidence}`).toBe(
            false,
          )
          expect(
            overlaps(entry.label, other.frame),
            `${entry.id} on ${other.id}: ${evidence}`,
          ).toBe(false)
        }
      }
      const byId = new Map(layout.map(entry => [entry.id, entry]))
      // The top row has the room above and stands on its frame like the tab of a folder; the row
      // below has a few screen px and sinks onto its own frame instead of rising into the Space
      // above.
      expect(
        Math.abs(byId.get('dense-0')!.label.bottom - byId.get('dense-0')!.frame.top),
      ).toBeLessThan(0.5)
      expect(byId.get('dense-3')!.label.bottom).toBeGreaterThan(byId.get('dense-3')!.frame.top)
      expect(byId.get('dense-3')!.label.top).toBeGreaterThanOrEqual(
        byId.get('dense-0')!.frame.bottom,
      )

      // A long name is cut to its Space; pointing at it shows all of it, on top, in place.
      const long = byId.get('dense-0')!
      expect(long.truncated, evidence).toBe(true)
      const longLabel = window.getByTestId('workspace-space-label-dense-0')
      await longLabel.hover()
      await expect
        .poll(async () => (await readCaptions(window)).find(entry => entry.id === long.id))
        .toMatchObject({ truncated: false })
      const hovered = (await readCaptions(window)).find(entry => entry.id === long.id)!
      expect(Math.abs(hovered.label.left - long.label.left)).toBeLessThan(0.5)
      expect(Math.abs(hovered.label.top - long.label.top)).toBeLessThan(0.5)
      expect(hovered.label.right).toBeGreaterThan(long.frame.right)
      expect(
        await longLabel.evaluate(element => {
          const rect = element.getBoundingClientRect()
          const hit = document.elementFromPoint(rect.right - 4, rect.top + rect.height / 2)
          return element.contains(hit)
        }),
      ).toBe(true)

      // Far away the name flies to its Space; it is not a rename.
      const title = window.getByTestId(`workspace-space-label-${TARGET}`)
      const renameField = window.getByTestId(`workspace-space-label-input-${TARGET}`)
      await expect(title).toHaveAccessibleName('Agents and their sessions')
      expect(await offCentre(window, TARGET)).toBeGreaterThan(60)
      await title.click()
      await expect(renameField).toHaveCount(0)
      await expect.poll(() => offCentre(window, TARGET)).toBeLessThan(24)
      await expect.poll(() => lodOf(window)).toBe('near')

      // From further away still, the Space's card does the same.
      await setZoom(window, 0.12)
      await window.getByTestId('canvas-space-card-dense-0').click({ position: { x: 40, y: 30 } })
      await expect.poll(() => offCentre(window, 'dense-0')).toBeLessThan(24)
      await expect(window.getByTestId('canvas-space-cards')).toHaveCount(0)
      // Going there is all it does: the Space is not selected as well.
      await expect(window.getByTestId('workspace-selection-bar')).toHaveCount(0)

      const near = window.getByTestId('workspace-space-label-dense-0')
      const nearField = window.getByTestId('workspace-space-label-input-dense-0')
      await near.click()
      await expect(nearField).toBeVisible()
      await expect(nearField).toBeFocused()
    } finally {
      await electronApp.close()
    }
  })
})
