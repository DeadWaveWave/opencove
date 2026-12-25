// The sky: the light and its glow, stars, long clouds and birds.
import { hash2 } from '../view/pixelWall/wallNoise'
import { LIGHT, type Press } from './covePress'

export function drawSky(press: Press): void {
  const { mood, light, unit, horizon, wide, tone } = press
  const reach = 2 * (mood.reach * unit) ** 2
  for (let y = 0; y < horizon; y += 1) {
    const depth = ((y + 0.5) / horizon) ** mood.skyCurve
    const base = mood.skyTop + (mood.skyLow - mood.skyTop) * depth
    for (let x = 0; x < wide; x += 1) {
      const away = light ? ((x - light.x) * 0.72) ** 2 + (y - light.y) ** 2 : 0
      tone[y * wide + x] = base + mood.glow * Math.exp(-away / reach)
    }
  }
  if (!press.plain) {
    drawStars(press)
    drawClouds(press)
  }
  drawDisc(press)
}

function drawStars({ plan, mood, unit, middle, horizon, wide, tone }: Press): void {
  for (let k = 0; k < 26 && mood.stars; k += 1) {
    const x = Math.round(middle + (hash2(plan.seed + 1, k) - 0.5) * 2.6 * unit)
    const y = Math.round(hash2(plan.seed + 2, k) ** 1.4 * horizon * 0.8)
    if (x >= 0 && x < wide && tone[y * wide + x]! < 3.4) {
      tone[y * wide + x] = k % 5 === 0 ? 6.4 : 4.6
    }
  }
}

/** Clouds are long flat bands that thin out at both ends, like mist in a woodcut. */
function drawClouds({ plan, mood, unit, middle, horizon, wide, tone }: Press): void {
  for (let k = 0; k < plan.clouds; k += 1) {
    const at = (n: number): number => hash2(plan.seed + 3 + k, n)
    const y = Math.round(horizon - (0.13 + at(1) * 0.4) * unit)
    const thick = Math.max(1, Math.round((0.012 + at(2) * 0.012) * unit))
    for (let band = 0; band < 2 + at(3) * 2; band += 1) {
      const half = (0.24 + at(4) * 0.4) * (1 - band * 0.28) * unit
      const x = middle + ((at(5) - 0.5) * 1.5 + (at(6 + band) - 0.5) * 0.3) * unit
      for (let row = Math.max(0, y - band * thick); row < y - (band - 1) * thick; row += 1) {
        for (let i = Math.max(0, Math.round(x - half)); i < Math.min(wide, x + half); i += 1) {
          tone[row * wide + i]! += mood.cloud * Math.min(1, (1 - Math.abs(i - x) / half) * 3.2)
        }
      }
    }
  }
}

function drawDisc({ plan, mood, plain, light, horizon, wide, tone, spot }: Press): void {
  if (!light) {
    return
  }
  const { x, y, r } = light
  const veil = plan.isVeiled && !plain && r > 3 ? Math.round(y + r * 0.3) : -r
  const thick = Math.max(1, Math.round(r * 0.18))
  for (let row = Math.max(0, Math.floor(y - r)); row < Math.min(horizon, y + r); row += 1) {
    const isVeil = row >= veil && row < veil + thick
    const half = isVeil ? r * 2 : Math.sqrt(Math.max(0, r * r - (row + 0.5 - y) ** 2))
    for (let i = Math.max(0, Math.round(x - half)); i < Math.min(wide, x + half); i += 1) {
      if (isVeil) {
        tone[row * wide + i]! += mood.cloud * 0.8
      } else {
        spot[row * wide + i] = LIGHT
      }
    }
  }
}

export function drawBirds({ plan, mood, unit, middle, horizon, wide, tone, spot }: Press): void {
  const wing = Math.max(1, Math.round(unit * 0.016))
  for (let k = 0; k < plan.birds; k += 1) {
    const at = (n: number): number => hash2(plan.seed + 9, n)
    const x = Math.round(middle - plan.side * (0.02 + at(1) * 0.16 + k * 0.075) * unit)
    const y = Math.round(horizon - (0.34 + at(2) * 0.08 + at(3 + k) * 0.09) * unit)
    for (let step = -wing; step <= wing; step += 1) {
      const i = (y - Math.round(Math.abs(step) / 2)) * wide + x + step
      if (x + step >= 0 && x + step < wide && i >= 0) {
        tone[i] = mood.land
        spot[i] = 0
      }
    }
  }
}
