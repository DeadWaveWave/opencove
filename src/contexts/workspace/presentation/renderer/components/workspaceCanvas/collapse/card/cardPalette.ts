import { useSyncExternalStore } from 'react'
import type { Rgb } from '@shared/design/oklch'
import { CARD_TONES } from '@shared/design/themeCardTokens'
import { parseWallColor } from '../../view/pixelWall/wallPalette'
import type { CardTone } from './cardContent'

/**
 * The card ramps as the canvas needs them: parsed once per theme from the `--cove-card-*` tokens
 * every theme carries (all themes stand on the Cove family). A pile bitmap is keyed by the
 * palette's version, so a theme switch redraws every pile once and nothing in between.
 */
export interface CardPalette {
  version: number
  appearance: 'dark' | 'light'
  ramps: Record<CardTone, { levels: readonly Rgb[]; plate: Rgb }>
}

/** Cove dark neutral, for a document without the tokens (a test page, a print preview). */
const FALLBACK_LEVELS: readonly Rgb[] = [
  [35, 40, 45],
  [53, 61, 68],
  [77, 88, 98],
  [106, 120, 133],
  [142, 156, 171],
  [218, 223, 229],
]
const FALLBACK_PLATE: Rgb = [20, 25, 30]

function readPalette(id: number): CardPalette {
  const style = getComputedStyle(document.documentElement)
  const read = (token: string, fallback: Rgb): Rgb =>
    parseWallColor(style.getPropertyValue(token)) ?? fallback
  const ramps = {} as CardPalette['ramps']
  for (const tone of CARD_TONES) {
    ramps[tone] = {
      levels: FALLBACK_LEVELS.map((color, level) => read(`--cove-card-${tone}-${level}`, color)),
      plate: read(`--cove-card-${tone}-plate`, FALLBACK_PLATE),
    }
  }
  const [r, g, b] = ramps.neutral.plate
  const appearance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5 ? 'light' : 'dark'
  return { version: id, appearance, ramps }
}

let current: CardPalette | null = null
// Only ever rises, so a bitmap drawn for an earlier theme can never match a later one.
let version = 0
const listeners = new Set<() => void>()

const onThemeChanged = () => {
  version += 1
  current = readPalette(version)
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener('opencove-theme-changed', onThemeChanged)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      window.removeEventListener('opencove-theme-changed', onThemeChanged)
      // A later subscriber reads afresh: the theme may have changed while nobody listened.
      current = null
    }
  }
}

function snapshot(): CardPalette {
  if (!current) {
    version += 1
    current = readPalette(version)
  }
  return current
}

export function useCardPalette(): CardPalette {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
