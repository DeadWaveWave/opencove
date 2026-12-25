// The water: a calm plane with short waves, what it mirrors, and the glitter under the light.
import { hash2 } from '../view/pixelWall/wallNoise'
import { FAR, GLINT, NEAR, type Press } from './covePress'
import { softLine } from './coveRandom'

export function drawWater(press: Press): void {
  const { mood, plain, light, unit, horizon, wide, high, tone, layer } = press
  for (let y = horizon; y < high; y += 1) {
    const deep = (y - horizon) / unit
    const base = mood.waterNear + (mood.waterFar - mood.waterNear) * Math.exp(-deep * 4.5)
    const spread = (light?.r ?? 0) + (0.1 + deep * 0.5) * unit
    const mirror = 2 * horizon - y - 1
    const share = plain || mirror < 0 ? 0 : Math.max(0, 0.75 - deep * 3)
    const shift = tremble(press, y, 0.02 + deep * 0.12)
    for (let x = 0; x < wide; x += 1) {
      const i = y * wide + x
      const aside = light ? ((x - light.x) / spread) ** 2 : 0
      const from = mirror * wide + Math.max(0, Math.min(wide - 1, x + shift))
      const water = base + mood.glow * 0.62 * Math.exp(-aside * 1.6 - deep * 1.8)
      tone[i] = layer[from] === FAR ? water + (tone[from]! - water) * share : water
    }
  }
  if (plain) {
    drawPlainGlitter(press)
  } else {
    drawWaves(press)
    drawGlitter(press)
  }
}

/** How far a row of water shifts what it mirrors. */
function tremble({ plan, unit }: Press, y: number, strength: number): number {
  return Math.round((softLine(plan.seed + 45, (y / unit) * 50) - 0.5) * strength * unit)
}

/** Calls `ink` for the dots of a row of dashes, laid out from `middle` to both sides. */
function forDashes(
  { wide, high }: Press,
  row: { y: number; middle: number; cell: number; half: number; salt: number },
  chance: (aside: number) => number,
  ink: (dot: number, aside: number) => void,
): void {
  const { y, middle, cell, half, salt } = row
  const cells = y < high ? Math.ceil(half / cell) : -1
  for (let k = -cells; k <= cells; k += 1) {
    const aside = Math.abs(k * cell) / half
    if (hash2(salt, k * 3) < chance(aside)) {
      const long = Math.max(1, Math.round(cell * (0.4 + 0.75 * hash2(salt, k * 3 + 1))))
      const from = Math.round(middle + (k + hash2(salt, k * 3 + 2) - 0.5) * cell - long / 2)
      for (let x = Math.max(0, from); x < Math.min(wide, from + long); x += 1) {
        ink(y * wide + x, aside)
      }
    }
  }
}

// On a small picture the rows keep at least a dot of water between them.

function drawWaves(press: Press): void {
  const { plan, unit, middle, horizon, high, wide, tone } = press
  let deep = 0.012
  for (let row = 0; deep * unit < high - horizon; row += 1) {
    const lift = row % 3 < 2 ? 0.9 : -0.7
    const y = horizon + Math.round(deep * unit)
    const cell = (0.05 + 0.02 * row) * unit
    forDashes(
      press,
      { y, middle, cell, half: wide / 2, salt: plan.seed + 50 + row },
      () => 0.3 + plan.swell * 0.25,
      dot => {
        tone[dot]! += lift
      },
    )
    deep += Math.max(2 / unit, 0.0125 + 0.0028 * row)
  }
}

function drawGlitter(press: Press): void {
  const { plan, mood, light, unit, horizon, high, tone, spot } = press
  if (!light) {
    return
  }
  let deep = 0.0045
  for (let row = 0; deep * unit < high - horizon; row += 1) {
    const y = horizon + Math.round(deep * unit)
    const half = (light.r + (0.012 + deep * 0.42) * unit) * 1.5
    const strength = mood.glitter * (1 - deep * 0.55) * 1.25
    forDashes(
      press,
      { y, middle: light.x, cell: (0.02 + 0.0036 * row) * unit, half, salt: plan.seed + 100 + row },
      aside => (1 - aside) * strength,
      (dot, aside) => {
        if (aside < 0.58) {
          spot[dot] = GLINT
        } else {
          tone[dot] = (tone[dot]! + 6) / 2
        }
      },
    )
    deep += Math.max(1.9 / unit, 0.0092 + 0.0015 * row)
  }
}

/** On a stamp the glitter is three dashes. */
function drawPlainGlitter({ plan, light, unit, horizon, wide, high, spot }: Press): void {
  if (!light) {
    return
  }
  const thick = Math.max(1, Math.round(unit * 0.03))
  for (let k = 0; k < 3; k += 1) {
    const top = horizon + 1 + k * Math.max(2, Math.round(unit * 0.09))
    const half = light.r * (1.2 - k * 0.3)
    const x = light.x + (hash2(plan.seed + 46, k) - 0.5) * light.r * 0.8
    for (let y = top; y < Math.min(high, top + thick); y += 1) {
      for (let i = Math.max(0, Math.round(x - half)); i < Math.min(wide, x + half); i += 1) {
        spot[y * wide + i] = GLINT
      }
    }
  }
}

/** Lays the landmark upside down under the line it stands on, broken by the waves. */
export function mirrorLandmark(press: Press, foot: number): void {
  const { plan, unit, wide, high, tone, layer, spot } = press
  for (let y = foot; y < Math.min(high, foot + 0.42 * unit); y += 1) {
    const deep = (y - foot) / unit
    const mirror = Math.round(foot - 1 - (y - foot) * 1.15)
    const share = 0.82 * (1 - deep * 2.2)
    // Every few rows a wave carries the sky across the mirror.
    const isWave = hash2(plan.seed + 47, Math.floor((y / unit) * 80)) < 0.2 + deep
    if (mirror < 0 || (deep > 0.02 && isWave)) {
      continue
    }
    const shift = tremble(press, y, 0.012 + deep * 0.16)
    for (let x = Math.max(0, -shift); x < Math.min(wide, wide - shift); x += 1) {
      const from = mirror * wide + x + shift
      const i = y * wide + x
      if (layer[from] === NEAR && layer[i] !== NEAR) {
        tone[i]! += (tone[from]! + 0.3 - tone[i]!) * share
        spot[i] = 0
      }
    }
  }
}
