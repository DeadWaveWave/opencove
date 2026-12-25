/**
 * A window seen as a card (workspace-cards.css): its paper, the paper of one that waits for you, the
 * well a picture or a terminal's output lies in, and the edges that make it a thing on the canvas.
 */
import { mixOver, oklch, toCss, type Rgb } from './oklch'
import type { GeneratedTheme } from './themeGenerator'

interface GlanceColors {
  paper: Rgb
  waitingPaper: Rgb
  well: Rgb
}

/** Opaque: what lies under a card costs nothing and cannot lower the contrast of its text. */
export function glanceColors(theme: GeneratedTheme): GlanceColors {
  const { neutral } = theme
  if (theme.input.appearance === 'dark') {
    return { paper: neutral[2]!, waitingPaper: oklch(0.221, 0.018, 82), well: neutral[0]! }
  }
  const paper: Rgb = [255, 255, 255]
  return {
    paper,
    waitingPaper: oklch(0.987, 0.014, 82),
    well: mixOver(neutral[11]!, 0.055, paper),
  }
}

export function glanceTokens(theme: GeneratedTheme): Record<string, string> {
  const dark = theme.input.appearance === 'dark'
  const { paper, waitingPaper, well } = glanceColors(theme)
  const ink = theme.neutral[11]!
  return {
    '--cove-glance-surface': toCss(paper),
    '--cove-glance-waiting-surface': toCss(waitingPaper),
    '--cove-glance-well': toCss(well),
    // Behind the few words that stand on a picture.
    '--cove-glance-scrim': dark ? toCss(well, 0.74) : toCss(paper, 0.88),
    '--cove-glance-edge': dark ? 'rgb(255 255 255 / 0.1)' : toCss(ink, 0.12),
    '--cove-glance-shine': dark ? 'rgb(255 255 255 / 0.06)' : toCss(paper),
    '--cove-glance-shadow': dark
      ? '0 4px 12px rgb(0 0 0 / 0.32)'
      : `0 3px 10px ${toCss(ink, 0.08)}`,
  }
}
