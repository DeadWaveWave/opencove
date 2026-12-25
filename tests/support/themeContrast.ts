/**
 * Contrast guarantees for generated themes.
 * The pixel wall is drawn by us, so every colour that can sit behind glass is enumerable;
 * text on glass is checked against all of them, not against a single nominal background.
 */
import { WALL_TONE } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallTone'
import { contrastRatio, deltaE, mixOver, simulateCvd, type Rgb } from '@shared/design/oklch'
import { ACCENT_HOVER_STEP, dangerDialog, type Ink } from '@shared/design/themeHostTokens'
import { statusPillColors } from '@shared/design/themeStatusTokens'
import { PIXEL_CYAN_STEP, resolveRoleColors } from '@shared/design/themeTokens'
import {
  ANSI_BACKGROUND_SLOTS,
  ANSI_KEYS,
  GLASS,
  KIND_FAMILIES,
  kindRoles,
  type AnsiKey,
  type GeneratedTheme,
  type KindFamilyId,
} from '@shared/design/themeGenerator'

export interface ContrastCheck {
  id: string
  ratio: number
  min: number
}

const WHITE: Rgb = [255, 255, 255]
const worst = (fg: Rgb, backgrounds: readonly Rgb[]): number =>
  Math.min(...backgrounds.map(b => contrastRatio(fg, b)))

/** Every opaque colour the background can show behind glass: its ground, and any light on it. */
export function wallBackdrops(theme: GeneratedTheme): Rgb[] {
  const lights: Rgb[] = [
    WHITE, // A finished run's wave.
    theme.accent[8]!,
    theme.accent[10]!,
    theme.amber[8]!,
    theme.red[8]!,
    theme.neutral[10]!,
    ...theme.pixel.currents,
  ]
  return [theme.pixel.cell, theme.roles.canvas].flatMap(ground => [
    ground,
    ...lights.map(light => mixOver(light, WALL_TONE.frost, ground)),
  ])
}

const MID_GREY: Rgb = [127.5, 127.5, 127.5]

export function glassBackgrounds(theme: GeneratedTheme) {
  const ap = theme.input.appearance
  const G = GLASS[ap]
  const frameColor = ap === 'dark' ? theme.neutral[1]! : theme.neutral[0]!
  const backs = wallBackdrops(theme)
  return {
    chrome: backs.map(b => mixOver(frameColor, G.chrome, b)),
    sheet: backs.map(b => mixOver(frameColor, G.sheet, b)),
  }
}

/**
 * What text on an acrylic overlay can sit on: the tint over pure black, pure white (a blurred
 * window or image behind a menu) and every wall colour, bare and under its grain. The grain is
 * uniform one-pixel noise that averages out under a glyph stroke, so text is checked against its
 * mean grey, not its extremes.
 */
export function acrylicBackgrounds(theme: GeneratedTheme): Rgb[] {
  const ap = theme.input.appearance
  const tint = ap === 'dark' ? theme.neutral[1]! : theme.neutral[0]!
  const behind: Rgb[] = [[0, 0, 0], [255, 255, 255], ...wallBackdrops(theme)]
  return behind.flatMap(b => {
    const surface = mixOver(tint, GLASS[ap].acrylic, b)
    return [surface, mixOver(MID_GREY, GLASS[ap].grain, surface)]
  })
}

/** All contrast rules for one generated theme (I5 + I6 + terminal palette + host dialogs). */
export function contrastChecks(theme: GeneratedTheme): ContrastCheck[] {
  const ap = theme.input.appearance
  const n = theme.neutral
  const g = glassBackgrounds(theme)
  const checks: ContrastCheck[] = [
    { id: 'text / canvas', ratio: contrastRatio(n[11]!, theme.roles.canvas), min: 4.5 },
    { id: 'text / surface', ratio: contrastRatio(n[11]!, theme.roles.surface), min: 4.5 },
    { id: 'secondary / surface', ratio: contrastRatio(n[10]!, theme.roles.surface), min: 4.5 },
    {
      id: 'on-accent / accent',
      ratio: contrastRatio(theme.roles.onAccent, theme.accent[8]!),
      min: 4.5,
    },
    { id: 'text / window', ratio: contrastRatio(n[11]!, theme.roles.plate), min: 4.5 },
    { id: 'secondary / window', ratio: contrastRatio(n[10]!, theme.roles.plate), min: 4.5 },
    {
      id: 'faint / window',
      ratio: contrastRatio(resolveRoleColors(theme).textFaint, theme.roles.plate),
      min: 4.5,
    },
    { id: 'secondary / chrome glass (worst)', ratio: worst(n[10]!, g.chrome), min: 4.5 },
    { id: 'secondary / settings sheet (worst)', ratio: worst(n[10]!, g.sheet), min: 4.5 },
    { id: 'text / acrylic (worst)', ratio: worst(n[11]!, acrylicBackgrounds(theme)), min: 4.5 },
    {
      id: 'secondary / acrylic (worst)',
      ratio: worst(n[10]!, acrylicBackgrounds(theme)),
      min: 4.5,
    },
  ]
  checks.push({
    id: 'on-accent / accent hover',
    ratio: contrastRatio(theme.roles.onAccent, theme.accent[ACCENT_HOVER_STEP[ap]]!),
    min: 4.5,
  })
  // Effect fragments (creation, closing, working rims) are graphics on window and shell surfaces.
  const fragments = {
    blue: kindRoles(theme, 'knowledge').solid,
    cyan: theme.accent[PIXEL_CYAN_STEP[ap]]!,
    mint: kindRoles(theme, 'shell').solid,
  }
  for (const [id, color] of Object.entries(fragments)) {
    checks.push({
      id: `pixel ${id} / elevated`,
      ratio: contrastRatio(color, theme.roles.surface),
      min: 3,
    })
  }
  for (const [tone, pill] of Object.entries(statusPillColors(theme))) {
    checks.push({
      id: `status pill ${tone}`,
      ratio: worst(pill.text, [pill.surface, theme.roles.plate]),
      min: 4.5,
    })
  }
  const danger = dangerDialog(theme)
  const sheets = [danger.sheetTop, danger.sheetBottom, mixOver(...danger.glow, danger.sheetTop)]
  const inkOn = ([color, alpha]: Ink, backs: readonly Rgb[]) =>
    Math.min(...backs.map(b => contrastRatio(mixOver(color, alpha, b), b)))
  for (const [id, value] of Object.entries(danger.text)) {
    checks.push({ id: `danger dialog ${id} (worst)`, ratio: inkOn(value, sheets), min: 4.5 })
  }
  checks.push({
    id: 'danger dialog status text (worst)',
    ratio: inkOn(
      danger.statusText,
      sheets.map(b => mixOver(...danger.status, b)),
    ),
    min: 4.5,
  })
  for (const id of Object.keys(KIND_FAMILIES) as KindFamilyId[]) {
    const r = kindRoles(theme, id)
    checks.push({
      id: `kind ${id} glyph / window`,
      ratio: contrastRatio(r.glyph, theme.roles.plate),
      min: 3,
    })
    checks.push({ id: `kind ${id} glyph / solid`, ratio: contrastRatio(r.on, r.solid), min: 3 })
  }
  for (const [label, s] of Object.entries(theme.labels)) {
    checks.push({
      id: `label ${label} ring / canvas`,
      ratio: contrastRatio(s[8]!, theme.roles.canvas),
      min: 3,
    })
  }
  const exempt = new Set<AnsiKey>(ANSI_BACKGROUND_SLOTS[ap])
  for (const key of ANSI_KEYS) {
    if (exempt.has(key)) {
      continue
    }
    checks.push({
      id: `ansi ${key} / window`,
      ratio: contrastRatio(theme.ansi[key], theme.roles.plate),
      min: 4.5,
    })
  }
  return checks
}

/** Minimum pairwise distance between the five kind solids, for normal vision and simulated CVD. */
export function kindSeparation(theme: GeneratedTheme) {
  const solids = (Object.keys(KIND_FAMILIES) as KindFamilyId[]).map(
    id => kindRoles(theme, id).solid,
  )
  const minFor = (map: (c: Rgb) => Rgb) => {
    let min = Infinity
    for (let i = 0; i < solids.length; i += 1) {
      for (let j = i + 1; j < solids.length; j += 1) {
        min = Math.min(min, deltaE(map(solids[i]!), map(solids[j]!)))
      }
    }
    return min
  }
  return {
    normal: minFor(c => c),
    protan: minFor(c => simulateCvd(c, 'protan')),
    deutan: minFor(c => simulateCvd(c, 'deutan')),
    tritan: minFor(c => simulateCvd(c, 'tritan')),
  }
}
