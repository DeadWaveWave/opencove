import type { View } from 'electron'
import type { WebsiteWindowBounds } from '../../../shared/contracts/dto'

/** Electron clips to a rounded path, and has none for a View below this many points. */
const MIN_CLIPPED_SIZE = 32

/**
 * Makes the host cut everything that a page draws outside it. Linux and Windows do so on their
 * own. On macOS a page is a layer, and only a View with a layer cuts the layers in it (#985).
 * Electron makes that layer for a blur, which shows nothing at radius 0.
 */
export function clipWebsiteHostView(
  hostView: View,
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform === 'darwin') {
    hostView.setBackgroundBlur(0)
  }
  hostView.setBorderRadius(1)
}

function resolveClippedSpan(
  start: number,
  size: number,
  pageStart: number,
  pageSize: number,
): { start: number; size: number } | null {
  const end = start + size
  if (size >= MIN_CLIPPED_SIZE) {
    return { start, size }
  }
  if (pageStart + pageSize <= end) {
    return { start, size: MIN_CLIPPED_SIZE }
  }
  if (pageStart >= start) {
    return { start: end - MIN_CLIPPED_SIZE, size: MIN_CLIPPED_SIZE }
  }
  return null
}

/**
 * Where the host goes so that exactly `visible` of `page` shows. A host with a layer shows nothing
 * below the smallest size, so it grows to the side on which the page has nothing more to show.
 * Null when the page goes on at both sides: it cannot be cut there and must not show.
 */
export function resolveWebsiteHostBounds(
  visible: WebsiteWindowBounds,
  page: WebsiteWindowBounds,
  platform: NodeJS.Platform = process.platform,
): WebsiteWindowBounds | null {
  if (platform !== 'darwin') {
    return visible
  }
  const across = resolveClippedSpan(visible.x, visible.width, page.x, page.width)
  const down = resolveClippedSpan(visible.y, visible.height, page.y, page.height)
  return across && down
    ? { x: across.start, y: down.start, width: across.size, height: down.size }
    : null
}
