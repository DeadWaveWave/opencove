/**
 * Collapsed card ramps: six levels per tone for the pixel pile, plus the card's solid plate.
 * Level 0 sits just off the plate and level 5 is the strongest: bright in dark themes, deep ink in
 * light ones, so "a higher level" always means "more contrast with the plate". Every tone shares
 * one lightness per level (OKLab), so no colour reads denser than another; waiting amber keeps
 * its own, brighter curve because it is the call.
 */
import { oklch, toCss, type Rgb } from './oklch'
import { KIND_FAMILIES, type Appearance, type GeneratedTheme } from './themeGenerator'

export const CARD_TONES = [
  'ai',
  'shell',
  'plan',
  'knowledge',
  'media',
  'neutral',
  'waiting',
  'failed',
] as const
export type CardTone = (typeof CARD_TONES)[number]

const LEVEL_L: Record<Appearance, readonly number[]> = {
  dark: [0.274, 0.355, 0.454, 0.565, 0.687, 0.902],
  light: [0.925, 0.87, 0.795, 0.715, 0.625, 0.45],
}
const WAITING_L: Record<Appearance, readonly number[]> = {
  dark: [0.318, 0.43, 0.566, 0.711, 0.833, 0.952],
  light: [0.955, 0.925, 0.885, 0.84, 0.79, 0.5],
}
/** Chroma per level as a share of the tone's chroma: the top level is a pale highlight in dark. */
const LEVEL_C: Record<Appearance, readonly number[]> = {
  dark: [0.42, 0.6, 0.8, 1, 1, 0.36],
  light: [0.3, 0.48, 0.66, 0.82, 0.95, 0.85],
}
/** Card plates: a touch deeper than the window plate in dark, the window plate in light. */
const PLATE: Record<Appearance, { l: number; c: number }> = {
  dark: { l: 0.211, c: 0.026 },
  light: { l: 0.978, c: 0.018 },
}

function toneHueChroma(tone: CardTone, ap: Appearance, theme: GeneratedTheme): [number, number] {
  switch (tone) {
    case 'waiting':
      return [88, ap === 'dark' ? 0.16 : 0.17]
    case 'failed':
      return [24, ap === 'dark' ? 0.18 : 0.19]
    case 'neutral':
      return [theme.input.baseHue, ap === 'dark' ? 0.027 : 0.03]
    default: {
      const family = KIND_FAMILIES[tone]
      // Dark ramps run a little under the window chroma of the greens, blues and oranges, which
      // read louder than purple and pink at the same OKLCH chroma on a dark plate.
      const dark = { ai: 0.172, shell: 0.125, plan: 0.14, knowledge: 0.15, media: 0.172 }[tone]
      return [family.hue, ap === 'dark' ? dark : family.chroma.light]
    }
  }
}

export interface CardRamp {
  levels: readonly Rgb[]
  plate: Rgb
}

export function cardRamps(theme: GeneratedTheme): Record<CardTone, CardRamp> {
  const ap = theme.input.appearance
  const ramps = {} as Record<CardTone, CardRamp>
  for (const tone of CARD_TONES) {
    const [hue, chroma] = toneHueChroma(tone, ap, theme)
    const L = tone === 'waiting' ? WAITING_L[ap] : LEVEL_L[ap]
    const plateChroma = tone === 'neutral' ? PLATE[ap].c / 2 : PLATE[ap].c
    ramps[tone] = {
      levels: L.map((l, i) => oklch(l, chroma * LEVEL_C[ap][i]!, hue)),
      plate: oklch(
        PLATE[ap].l + (tone === 'waiting' && ap === 'dark' ? 0.017 : 0),
        plateChroma,
        hue,
      ),
    }
  }
  return ramps
}

/** The card's lift off the wall and its hairline edge, at rest and under the pointer. */
const CARD_CHROME: Record<Appearance, Record<string, string>> = {
  dark: {
    '--cove-card-shadow': '0 6px 18px rgb(0 0 0 / 0.4)',
    '--cove-card-shadow-hover': '0 8px 22px rgb(0 0 0 / 0.5)',
    '--cove-card-edge': 'rgb(255 255 255 / 0.045)',
    '--cove-card-edge-hover': 'rgb(255 255 255 / 0.2)',
  },
  light: {
    '--cove-card-shadow': '0 1px 2px rgb(27 29 32 / 0.07), 0 6px 18px rgb(27 29 32 / 0.11)',
    '--cove-card-shadow-hover': '0 2px 4px rgb(27 29 32 / 0.08), 0 10px 24px rgb(27 29 32 / 0.16)',
    '--cove-card-edge': 'rgb(27 29 32 / 0.07)',
    '--cove-card-edge-hover': 'rgb(27 29 32 / 0.16)',
  },
}

/**
 * `--cove-card-<tone>-<0…5>` and `--cove-card-<tone>-plate`, which the card reads at draw time,
 * and the card's shadow and edge for the appearance.
 */
export function cardRampTokens(theme: GeneratedTheme): Record<string, string> {
  return {
    ...Object.fromEntries(
      Object.entries(cardRamps(theme)).flatMap(([tone, ramp]) => [
        ...ramp.levels.map((color, level) => [`--cove-card-${tone}-${level}`, toCss(color)]),
        [`--cove-card-${tone}-plate`, toCss(ramp.plate)],
      ]),
    ),
    ...CARD_CHROME[theme.input.appearance],
  }
}
