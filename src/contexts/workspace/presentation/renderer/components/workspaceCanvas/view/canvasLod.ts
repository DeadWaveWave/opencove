/**
 * Two levels of detail for the canvas (Tide phase 4). Below 25% every expanded window is drawn as
 * a glass tile with its kind, title and status; above 28% windows are themselves again. The gap
 * keeps the view from flickering at the boundary. Website windows freeze their native view on
 * the same thresholds, so the canvas has one notion of "far".
 */
export const CANVAS_FAR_ENTER_ZOOM = 0.25
export const CANVAS_FAR_EXIT_ZOOM = 0.28

export type CanvasLod = 'near' | 'far'

/** Clicking a tile flies at least this close, so the window is readable when it lands. */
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
