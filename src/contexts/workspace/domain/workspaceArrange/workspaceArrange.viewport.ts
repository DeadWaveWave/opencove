import type { Size } from '../workspaceNodeSizing'

/** The canvas size an arrange plans for when its caller has no window to measure. */
export const WORKSPACE_ARRANGE_DEFAULT_VIEWPORT: Readonly<Size> = { width: 1440, height: 900 }

const DEFAULT_VIEWPORT_MARGIN_PX = 96
const MIN_WRAP_WIDTH_PX = 720
const MAX_WRAP_WIDTH_PX = 3200

export function resolveViewportAspectRatio(viewport?: Partial<Size>): number {
  const width =
    typeof viewport?.width === 'number' && Number.isFinite(viewport.width) && viewport.width > 0
      ? viewport.width
      : WORKSPACE_ARRANGE_DEFAULT_VIEWPORT.width
  const height =
    typeof viewport?.height === 'number' && Number.isFinite(viewport.height) && viewport.height > 0
      ? viewport.height
      : WORKSPACE_ARRANGE_DEFAULT_VIEWPORT.height

  if (height <= 0) {
    return 16 / 9
  }

  const ratio = width / height
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return 16 / 9
  }

  return ratio
}

/** The width the canvas arrange wraps rows at for a viewport, scaled from the default one. */
export function resolveArrangeWrapWidth(viewport: Size): number {
  const { width: defaultWidth, height: defaultHeight } = WORKSPACE_ARRANGE_DEFAULT_VIEWPORT
  const defaultAspect = defaultWidth / defaultHeight
  const aspect =
    viewport.height > 0 && Number.isFinite(viewport.width / viewport.height)
      ? viewport.width / viewport.height
      : defaultAspect
  const wrapWidth = (defaultWidth - DEFAULT_VIEWPORT_MARGIN_PX) * (aspect / defaultAspect)

  return Math.max(MIN_WRAP_WIDTH_PX, Math.min(MAX_WRAP_WIDTH_PX, Math.round(wrapWidth)))
}
