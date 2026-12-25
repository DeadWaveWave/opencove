export const SPACE_VISUAL_SCALE_EVENT = 'cove-space-visual-scale'

/** What the canvas projects from its zoom without rendering (useSpaceVisualScale). */
export function resolveSpaceVisualScale(viewportZoom: number) {
  const zoom = Number.isFinite(viewportZoom) && viewportZoom > 0 ? viewportZoom : 1
  return {
    zoom,
    // Window identity stripes stay about one screen pixel thick. Half-pixel steps mean the value,
    // which every window inherits, changes a few times across the zoom range instead of every step.
    identityStripe: Math.max(2, Math.min(6, Math.round(2 / zoom) / 2)),
  }
}
