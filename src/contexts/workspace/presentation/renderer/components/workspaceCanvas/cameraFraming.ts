import { MAX_CANVAS_ZOOM, MIN_CANVAS_ZOOM } from './constants'

/** What the camera looks at: the canvas point in the middle of the view, and the zoom. */
export interface CameraView {
  x: number
  y: number
  zoom: number
}

export interface CameraSize {
  width: number
  height: number
}

export interface CanvasBounds {
  x: number
  y: number
  width: number
  height: number
}

/** Screen pixels of the view that something floats over, from its right and its bottom edge. */
export interface CoveredEdges {
  right: number
  bottom: number
}

/** The air around what is framed, in screen pixels: enough to read as "the whole of it". */
export const FRAME_MARGIN_PX = 48
const NOTHING_COVERED: CoveredEdges = { right: 0, bottom: 0 }
/** A window that fits at 100% with only this much air is shown at 100%, where its text is sharp. */
const ACTUAL_SIZE_MARGIN_PX = 16
/** Only something this small on screen at 100% is enlarged, and never beyond this. */
const SMALL_WIDTH_PX = 420
const SMALL_HEIGHT_PX = 320
const SMALL_MAX_ZOOM = 1.5

export function toCameraView(
  viewport: { x: number; y: number; zoom: number },
  size: CameraSize,
): CameraView {
  return {
    x: (size.width / 2 - viewport.x) / viewport.zoom,
    y: (size.height / 2 - viewport.y) / viewport.zoom,
    zoom: viewport.zoom,
  }
}

/** The view that shows all of `bounds`. It never enlarges past 100% unless they are small. */
export function frameBounds(
  bounds: CanvasBounds,
  size: CameraSize,
  covered: CoveredEdges = NOTHING_COVERED,
): CameraView {
  const fitWithin = (margin: number): number =>
    Math.min(
      (size.width - covered.right - margin * 2) / Math.max(1, bounds.width),
      (size.height - covered.bottom - margin * 2) / Math.max(1, bounds.height),
    )
  const isSmall = bounds.width <= SMALL_WIDTH_PX && bounds.height <= SMALL_HEIGHT_PX
  const fit = Math.min(fitWithin(FRAME_MARGIN_PX), isSmall ? SMALL_MAX_ZOOM : 1)
  const wanted = fit < 1 && fitWithin(ACTUAL_SIZE_MARGIN_PX) >= 1 ? 1 : fit
  const zoom = Math.max(MIN_CANVAS_ZOOM, Math.min(MAX_CANVAS_ZOOM, wanted))
  return {
    x: bounds.x + (bounds.width + covered.right / zoom) / 2,
    y: bounds.y + (bounds.height + covered.bottom / zoom) / 2,
    zoom,
  }
}

export function unionBounds(rects: readonly CanvasBounds[]): CanvasBounds | null {
  if (rects.length === 0) {
    return null
  }
  const x = Math.min(...rects.map(rect => rect.x))
  const y = Math.min(...rects.map(rect => rect.y))
  return {
    x,
    y,
    width: Math.max(...rects.map(rect => rect.x + rect.width)) - x,
    height: Math.max(...rects.map(rect => rect.y + rect.height)) - y,
  }
}

/** Whether the camera stands where it was sent. A pixel or two is what landing on it leaves. */
export function isSameCameraView(left: CameraView, right: CameraView): boolean {
  const zoom = Math.min(left.zoom, right.zoom)
  return (
    Math.abs(left.zoom / right.zoom - 1) < 0.01 &&
    Math.abs(left.x - right.x) * zoom < 3 &&
    Math.abs(left.y - right.y) * zoom < 3
  )
}

/** Whether two views show different places: a nudge or a small zoom step is the same place. */
export function isDifferentPlace(left: CameraView, right: CameraView, size: CameraSize): boolean {
  const zoom = Math.min(left.zoom, right.zoom)
  return (
    Math.max(left.zoom / right.zoom, right.zoom / left.zoom) >= 1.25 ||
    Math.abs(left.x - right.x) * zoom >= size.width / 4 ||
    Math.abs(left.y - right.y) * zoom >= size.height / 4
  )
}
