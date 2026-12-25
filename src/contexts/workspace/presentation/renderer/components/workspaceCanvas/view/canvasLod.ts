/**
 * The canvas's own two levels: `far` begins below 25% and ends above 28%, so the view does not
 * flicker at the boundary. What a window is drawn as has more steps of its own (`WindowLod` below).
 */
export const CANVAS_FAR_ENTER_ZOOM = 0.25
export const CANVAS_FAR_EXIT_ZOOM = 0.28

export type CanvasLod = 'near' | 'far'

/** Clicking a card flies at least this close, so the window is itself when it lands. */
export const FAR_VIEW_FLY_MIN_ZOOM = 0.6

/** The canvas root carries the current level; useSpaceVisualScale is its only writer. */
export const CANVAS_LOD_ATTRIBUTE = 'data-cove-lod'

export function resolveCanvasLod(zoom: number, previous: CanvasLod, enabled = true): CanvasLod {
  if (!enabled || !Number.isFinite(zoom) || zoom <= 0) {
    return 'near'
  }
  return zoom <= (previous === 'far' ? CANVAS_FAR_EXIT_ZOOM : CANVAS_FAR_ENTER_ZOOM)
    ? 'far'
    : 'near'
}

/**
 * What an expanded window is drawn as. Up close it is the window itself. Too small to read, it is
 * a glance card of the same size whose text keeps its screen size. Further out a tile holds only
 * icon, title and status, and from far away each Space is one card that stands for its windows.
 */
export type WindowLod = 'live' | 'glance' | 'tile' | 'space'
export const WINDOW_LOD_ATTRIBUTE = 'data-cove-window-lod'
export const GLANCE_ENTER_ZOOM = 0.55
export const GLANCE_EXIT_ZOOM = 0.6
/** A whole project on a laptop is often just under 25%: its cards still have room for a few lines. */
export const TILE_ENTER_ZOOM = 0.22
export const TILE_EXIT_ZOOM = 0.24
export const SPACE_CARD_ENTER_ZOOM = 0.2
export const SPACE_CARD_EXIT_ZOOM = 0.22
/** Opening a Space card goes at least this close, so that its windows take the card's place. */
export const SPACE_CARD_LEAVE_ZOOM = 0.23
const WINDOW_LADDER: readonly { lod: WindowLod; enter: number; exit: number }[] = [
  { lod: 'space', enter: SPACE_CARD_ENTER_ZOOM, exit: SPACE_CARD_EXIT_ZOOM },
  { lod: 'tile', enter: TILE_ENTER_ZOOM, exit: TILE_EXIT_ZOOM },
  { lod: 'glance', enter: GLANCE_ENTER_ZOOM, exit: GLANCE_EXIT_ZOOM },
]
const WINDOW_RANK: Record<WindowLod, number> = { space: 0, tile: 1, glance: 2, live: 3 }

/** The setting that turns cards off keeps every window live. */
export function resolveWindowLod(zoom: number, previous: WindowLod, enabled = true): WindowLod {
  if (!enabled || !Number.isFinite(zoom) || zoom <= 0) {
    return 'live'
  }
  for (const step of WINDOW_LADDER) {
    const limit = WINDOW_RANK[previous] <= WINDOW_RANK[step.lod] ? step.exit : step.enter
    if (step.lod === 'glance' ? zoom < limit : zoom <= limit) {
      return step.lod
    }
  }
  return 'live'
}

/** Whether windows are drawn as cards now: a card stands for its whole window under the pointer. */
export function areWindowsCards(scope: Element | null): boolean {
  return (scope?.getAttribute(WINDOW_LOD_ATTRIBUTE) ?? 'live') !== 'live'
}

/**
 * Collapsed cards have their own ladder. Full card from 60%; below it one title line drawn at a
 * fixed screen size; in far view (the canvas thresholds, whether or not far tiles are on) no text,
 * only the plate, pile and glyph cell; and once the card is under 13 screen pixels tall its glyph
 * cell is a single lit pixel. Each step has a small gap on the way back so it never flickers.
 */
export type CardLod = 'full' | 'title' | 'glyph' | 'dot'
export const CARD_LOD_ATTRIBUTE = 'data-cove-card-lod'
/** The canvas zoom the card bands draw with, in steps; written only outside the full band. */
export const CARD_ZOOM_PROPERTY = '--cove-card-zoom'
const CARD_TITLE_ENTER_ZOOM = 0.6
const CARD_TITLE_EXIT_ZOOM = 0.62
/** 13 screen pixels of an 80px card. */
const CARD_DOT_ENTER_ZOOM = 13 / 80
const CARD_DOT_EXIT_ZOOM = 14 / 80
const CARD_LADDER: readonly { lod: CardLod; enter: number; exit: number }[] = [
  { lod: 'dot', enter: CARD_DOT_ENTER_ZOOM, exit: CARD_DOT_EXIT_ZOOM },
  { lod: 'glyph', enter: CANVAS_FAR_ENTER_ZOOM, exit: CANVAS_FAR_EXIT_ZOOM },
  { lod: 'title', enter: CARD_TITLE_ENTER_ZOOM, exit: CARD_TITLE_EXIT_ZOOM },
]
const CARD_RANK: Record<CardLod, number> = { dot: 0, glyph: 1, title: 2, full: 3 }

export function resolveCardLod(zoom: number, previous: CardLod): CardLod {
  if (!Number.isFinite(zoom) || zoom <= 0) {
    return 'full'
  }
  for (const step of CARD_LADDER) {
    // Already at or below this step: stay until the zoom passes its exit threshold.
    const limit = CARD_RANK[previous] <= CARD_RANK[step.lod] ? step.exit : step.enter
    if (step.lod === 'title' ? zoom < limit : zoom <= limit) {
      return step.lod
    }
  }
  return 'full'
}

/** The zoom the bands draw with, in 2% steps so the canvas root restyles rarely. */
export function quantizeCardZoom(zoom: number): string {
  return (Math.round(zoom * 50) / 50).toFixed(2)
}
