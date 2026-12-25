import { expect, type Page } from '@playwright/test'
import { readSpaceIdentity } from './workspace-canvas.color-identity.helpers'

interface Box {
  left: number
  right: number
  top: number
  bottom: number
}

export const boxesOverlap = (a: Box, b: Box): boolean =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5

/**
 * Every Space says its name once and readably: in its caption, which stays within its own width and
 * off its neighbours, or, from far away, on its card, which covers exactly the Space.
 */
export async function expectSpaceNames(page: Page, shown: 'captions' | 'cards') {
  await expect(async () => {
    const spaces = await readSpaceIdentity(page)
    expect(spaces.length).toBeGreaterThan(0)
    const evidence = JSON.stringify(spaces)
    for (const { id, frame, caption, card } of spaces) {
      if (shown === 'cards') {
        expect(caption.visible, `${id} caption: ${evidence}`).toBe(false)
        expect(card, `${id} card: ${evidence}`).not.toBeNull()
        for (const side of ['left', 'right', 'top', 'bottom'] as const) {
          expect(Math.abs(card!.box[side] - frame[side]), `${id} ${side}`).toBeLessThan(1)
        }
        expect(card!.font, `${id} card font: ${evidence}`).toBeGreaterThanOrEqual(11.9)
        continue
      }
      expect(card, `${id} card: ${evidence}`).toBeNull()
      expect(caption.visible, `${id} caption: ${evidence}`).toBe(true)
      // 13px up close and 15px from afar, unless a Space above leaves it less height than that.
      expect(caption.font, `${id} caption font: ${evidence}`).toBeGreaterThanOrEqual(10.9)
      expect(caption.font, `${id} caption font: ${evidence}`).toBeLessThanOrEqual(15.5)
      expect(caption.box.left, `${id} left: ${evidence}`).toBeGreaterThan(frame.left - 5)
      expect(caption.box.right, `${id} right: ${evidence}`).toBeLessThan(frame.right + 5)
      for (const other of spaces) {
        if (other.id !== id) {
          expect(
            boxesOverlap(caption.box, other.caption.box),
            `${id}/${other.id}: ${evidence}`,
          ).toBe(false)
        }
      }
    }
  }).toPass({ timeout: 5000 })
}
