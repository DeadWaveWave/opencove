import { useEffect, useState } from 'react'
import type { Rgb } from '@shared/design/oklch'
import type { CardTone } from './cardContent'
import { CARD_HEIGHT, CARD_WIDTH, buildCardPile, type PileCell, type PileMood } from './cardMosaic'
import type { CardPalette } from './cardPalette'
import type { ImageColorGrid } from './cardImageColors'

/**
 * The still pile is one cached bitmap per (node, mood, tone, theme), shown as an `<img>`: a
 * canvas per card is a compositor layer each, and many of them make panning slow. Bitmaps are
 * reference counted; a few unused ones stay for cards that scroll back in, the rest are freed.
 */
export const PILE_SCALE = 2
const IDLE_KEPT = 64

export interface PileSource {
  seed: string
  mood: PileMood
  tone: CardTone
  palette: CardPalette
  /** An image card's pile takes its colours from the image. */
  image: ImageColorGrid | null
}

/** A grain's colour at a level: the tone's ramp, or the image under it, darker toward the text. */
export type GrainFill = (cell: PileCell, level: number) => Rgb

const DARK_IMAGE_GAIN = [0.6, 0.74, 0.88, 1, 1.1, 1.2]
const LIGHT_IMAGE_MIX = [0.3, 0.46, 0.62, 0.78, 0.9, 1]

export function grainFill(
  palette: CardPalette,
  tone: CardTone,
  image: ImageColorGrid | null,
): GrainFill {
  const levels = palette.ramps[tone].levels
  if (!image) {
    return (_cell, level) => levels[Math.max(0, Math.min(5, level))]!
  }
  return (cell, level) => {
    const at = Math.max(0, Math.min(5, level))
    const u = Math.min(image.cols - 1, Math.floor(((cell.x + 4) / CARD_WIDTH) * image.cols))
    const v = Math.min(image.rows - 1, Math.floor(((cell.y + 4) / CARD_HEIGHT) * image.rows))
    const offset = (v * image.cols + u) * 3
    const color = [image.data[offset]!, image.data[offset + 1]!, image.data[offset + 2]!]
    if (palette.appearance === 'light') {
      const t = LIGHT_IMAGE_MIX[at]!
      return color.map(c => Math.round(255 + (Math.min(255, c * 1.15) - 255) * t)) as unknown as Rgb
    }
    return color.map(c => Math.min(255, Math.round(c * DARK_IMAGE_GAIN[at]!))) as unknown as Rgb
  }
}

/** Paints grains at their level and opacity; the motion layer uses the same brush. */
export function paintGrains(
  context: CanvasRenderingContext2D,
  grains: Iterable<{ cell: PileCell; level: number; opacity: number }>,
  fill: GrainFill,
): void {
  for (const { cell, level, opacity } of grains) {
    const [r, g, b] = fill(cell, level)
    context.globalAlpha = opacity
    context.fillStyle = `rgb(${r} ${g} ${b})`
    context.fillRect(
      cell.x * PILE_SCALE,
      cell.y * PILE_SCALE,
      cell.w * PILE_SCALE,
      cell.h * PILE_SCALE,
    )
  }
  context.globalAlpha = 1
}

export function createPileCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = CARD_WIDTH * PILE_SCALE
  canvas.height = CARD_HEIGHT * PILE_SCALE
  return canvas
}

interface Entry {
  url: string | null
  ready: Promise<string | null>
  refs: number
}
const entries = new Map<string, Entry>()

function pileKey({ seed, mood, tone, palette, image }: PileSource): string {
  return [
    seed,
    mood.density,
    mood.top,
    mood.quiet ? 1 : 0,
    mood.broken ? 1 : 0,
    tone,
    palette.version,
    image?.id ?? '',
  ].join('|')
}

function render(source: PileSource): Promise<string | null> {
  const canvas = createPileCanvas()
  const context = canvas.getContext('2d')
  if (!context || typeof canvas.toBlob !== 'function') {
    return Promise.resolve(null)
  }
  const cells = buildCardPile(source.seed, source.mood)
  paintGrains(
    context,
    cells
      .filter(cell => cell.level >= 0)
      .map(cell => ({ cell, level: cell.level, opacity: cell.opacity })),
    grainFill(source.palette, source.tone, source.image),
  )
  return new Promise(resolve => {
    canvas.toBlob(blob => resolve(blob ? URL.createObjectURL(blob) : null), 'image/png')
  })
}

function release(key: string): void {
  const entry = entries.get(key)
  if (!entry) {
    return
  }
  entry.refs -= 1
  if (entry.refs > 0) {
    return
  }
  // Keep the most recently released few; Map order is insertion order, so re-insert at the end.
  entries.delete(key)
  entries.set(key, entry)
  const idle = [...entries].filter(([, value]) => value.refs === 0)
  for (const [staleKey, stale] of idle.slice(0, Math.max(0, idle.length - IDLE_KEPT))) {
    entries.delete(staleKey)
    void stale.ready.then(url => url && URL.revokeObjectURL(url))
  }
}

interface PileImage {
  url: string
  /** Drawn while this card watched, not taken from the cache: the card fades it in. */
  fresh: boolean
}

/**
 * The pile bitmap, or null while it draws (and where there is no canvas, as in tests). A bitmap
 * already in the cache shows at once; only one that arrives after the card mounted is `fresh`, so a
 * card scrolling back into view or a workspace switch does not fade its pile again.
 */
export function usePileImage(source: PileSource): PileImage | null {
  const key = pileKey(source)
  const [loaded, setLoaded] = useState<{ key: string; image: PileImage | null } | null>(() => {
    const url = entries.get(key)?.url
    return url ? { key, image: { url, fresh: false } } : null
  })
  useEffect(() => {
    let entry = entries.get(key)
    if (!entry) {
      const created: Entry = { url: null, ready: render(source), refs: 0 }
      void created.ready.then(url => {
        created.url = url
      })
      entries.set(key, created)
      entry = created
    }
    entry.refs += 1
    const fresh = entry.url === null
    let live = true
    void entry.ready.then(url => {
      if (live) {
        setLoaded({ key, image: url ? { url, fresh } : null })
      }
    })
    return () => {
      live = false
      release(key)
    }
    // The key names everything the bitmap is drawn from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  if (loaded?.key === key) {
    return loaded.image
  }
  const cached = entries.get(key)?.url
  return cached ? { url: cached, fresh: false } : null
}
