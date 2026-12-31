import type { WebsiteWindowBounds } from '@shared/contracts/dto'

export interface WebsiteViewportState {
  bounds: WebsiteWindowBounds
  viewportBounds: WebsiteWindowBounds
  canvasZoom: number
}

export const HIDDEN_WEBSITE_BOUNDS: WebsiteWindowBounds = {
  x: 0,
  y: 0,
  width: 0,
  height: 0,
}

function resolveViewportBounds(element: Element | null): WebsiteWindowBounds | null {
  if (!element) {
    return null
  }

  const rect = element.getBoundingClientRect()
  if (
    !Number.isFinite(rect.left) ||
    !Number.isFinite(rect.top) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height)
  ) {
    return null
  }

  if (rect.width <= 0 || rect.height <= 0) {
    return null
  }

  return {
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height,
  }
}

/**
 * The canvas area a website page may cover. `.workspace-main` is its own grid cell, so its rect
 * already ends where the header and the sidebar begin in every shell layout.
 */
export function resolveWebsiteWorkspaceBounds(
  element: HTMLDivElement | null,
): WebsiteWindowBounds | null {
  const workspaceMain =
    element?.closest('.workspace-main') ?? document.querySelector('.workspace-main')
  return workspaceMain
    ? resolveViewportBounds(workspaceMain)
    : { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }
}

function intersectBounds(
  source: WebsiteWindowBounds,
  clip: WebsiteWindowBounds,
): WebsiteWindowBounds | null {
  const left = Math.max(source.x, clip.x)
  const top = Math.max(source.y, clip.y)
  const right = Math.min(source.x + source.width, clip.x + clip.width)
  const bottom = Math.min(source.y + source.height, clip.y + clip.height)

  if (right <= left || bottom <= top) {
    return null
  }

  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  }
}

function normalizeBounds(bounds: WebsiteWindowBounds): WebsiteWindowBounds {
  const devicePixelRatio = window.devicePixelRatio
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1

  const leftPx = Number.isFinite(bounds.x) ? Math.floor(bounds.x * dpr) : 0
  const topPx = Number.isFinite(bounds.y) ? Math.floor(bounds.y * dpr) : 0
  const rightPx = Number.isFinite(bounds.x + bounds.width)
    ? Math.ceil((bounds.x + bounds.width) * dpr)
    : leftPx
  const bottomPx = Number.isFinite(bounds.y + bounds.height)
    ? Math.ceil((bounds.y + bounds.height) * dpr)
    : topPx

  return {
    x: leftPx / dpr,
    y: topPx / dpr,
    width: Math.max(0, (rightPx - leftPx) / dpr),
    height: Math.max(0, (bottomPx - topPx) / dpr),
  }
}

/** Clip only the native host; the browser viewport retains its full layout dimensions. */
function resolvePixelRevealBounds(
  element: HTMLDivElement | null,
  bounds: WebsiteWindowBounds,
): WebsiteWindowBounds {
  const node = element?.closest('.react-flow__node')
  if (!(node instanceof HTMLElement)) {
    return bounds
  }
  const value = getComputedStyle(node).getPropertyValue('--cove-pixel-reveal-front').trim()
  const front = Number(value)
  if (!value || !Number.isFinite(front)) {
    return bounds
  }
  const rect = node.getBoundingClientRect()
  if (!Number.isFinite(rect.left) || !Number.isFinite(rect.width)) {
    return bounds
  }
  const dpr =
    Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
      ? window.devicePixelRatio
      : 1
  const right = Math.floor((rect.left + rect.width * Math.min(1, Math.max(0, front))) * dpr) / dpr
  const width = Math.max(0, Math.min(bounds.x + bounds.width, right) - bounds.x)
  return width > 0 ? { ...bounds, width } : HIDDEN_WEBSITE_BOUNDS
}

/** Native views cannot inherit DOM overflow clipping during the shell's fold/unfold. */
function resolveCollapseMotionBounds(
  element: HTMLDivElement | null,
  bounds: WebsiteWindowBounds,
): WebsiteWindowBounds {
  const shell = element?.closest('.cove-node-presentation[data-cove-collapse-motion]')
  if (!shell) {
    return bounds
  }
  const surface = shell.querySelector('.cove-node-presentation__surface')
  let visible = bounds
  for (const clipElement of surface ? [shell, surface] : [shell]) {
    const clip = resolveViewportBounds(clipElement)
    const intersection = clip ? intersectBounds(visible, clip) : null
    if (!intersection) {
      return HIDDEN_WEBSITE_BOUNDS
    }
    visible = intersection
  }
  return visible
}

export function resolveViewportState(
  element: HTMLDivElement | null,
  canvasZoom: number,
): WebsiteViewportState | null {
  const rawViewportBounds = resolveViewportBounds(element)
  if (!rawViewportBounds) {
    return null
  }

  const rawWorkspaceBounds = resolveWebsiteWorkspaceBounds(element)
  if (!rawWorkspaceBounds) {
    return null
  }

  const viewportBounds = normalizeBounds(rawViewportBounds)
  const workspaceBounds = normalizeBounds(rawWorkspaceBounds)
  const visibleBounds = intersectBounds(viewportBounds, workspaceBounds)
  if (!visibleBounds) {
    return null
  }

  return {
    bounds: resolveCollapseMotionBounds(element, resolvePixelRevealBounds(element, visibleBounds)),
    viewportBounds,
    canvasZoom,
  }
}

/**
 * The page with the place that an open list or question takes above it. That place comes and goes
 * while the window stays where it is, so it must not count as a move of the page.
 */
function resolvePageAreaBounds(element: HTMLDivElement | null): WebsiteWindowBounds | null {
  const page = resolveViewportBounds(element)
  const toolbar = resolveViewportBounds(
    element?.closest('.website-node__surface')?.querySelector('.website-node__browser-tools') ??
      null,
  )
  if (!page || !toolbar) {
    return page
  }
  const top = toolbar.y + toolbar.height
  return { ...page, y: top, height: page.y + page.height - top }
}

/** How far the page lies from the middle of the canvas: 0 in the middle, 1 at the edge. */
export function resolveViewportFocusRatio(element: HTMLDivElement | null): number | null {
  const viewportBounds = resolvePageAreaBounds(element)
  if (!viewportBounds) {
    return null
  }

  const workspaceBounds = resolveWebsiteWorkspaceBounds(element)
  if (!workspaceBounds) {
    return null
  }

  const viewportCenterX = viewportBounds.x + viewportBounds.width / 2
  const viewportCenterY = viewportBounds.y + viewportBounds.height / 2
  const workspaceCenterX = workspaceBounds.x + workspaceBounds.width / 2
  const workspaceCenterY = workspaceBounds.y + workspaceBounds.height / 2

  const halfWorkspaceWidth = workspaceBounds.width / 2
  const halfWorkspaceHeight = workspaceBounds.height / 2
  if (halfWorkspaceWidth <= 0 || halfWorkspaceHeight <= 0) {
    return null
  }

  const ratioX = Math.abs(viewportCenterX - workspaceCenterX) / halfWorkspaceWidth
  const ratioY = Math.abs(viewportCenterY - workspaceCenterY) / halfWorkspaceHeight

  return Math.max(ratioX, ratioY)
}

function boundsEqual(a: WebsiteWindowBounds | null, b: WebsiteWindowBounds | null): boolean {
  if (!a || !b) {
    return a === b
  }

  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

export function viewportStateEqual(
  a: WebsiteViewportState | null,
  b: WebsiteViewportState | null,
): boolean {
  if (!a || !b) {
    return a === b
  }

  return (
    boundsEqual(a.bounds, b.bounds) &&
    boundsEqual(a.viewportBounds, b.viewportBounds) &&
    a.canvasZoom === b.canvasZoom
  )
}
