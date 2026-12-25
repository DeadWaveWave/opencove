// The land: what lies far away, the landmark, and the shore right in front of us.
import { hash2 } from '../view/pixelWall/wallNoise'
import { createBrush, place, smooth } from './coveBrush'
import type { CovePlan } from './covePlan'
import { FAR, type Press } from './covePress'
import { randomStream, softLine } from './coveRandom'

/** Height above the horizon at x, for the nearer line or for the paler one behind it. */
function farHeight({ seed, far, peakX }: CovePlan, x: number, isBehind: boolean): number {
  const line = (step: number, n: number): number =>
    softLine(seed + n + (isBehind ? 7 : 0), x * step)
  switch (far) {
    case 'hills':
      return isBehind ? 0.03 + 0.15 * line(1.7, 20) : 0.012 + 0.085 * line(2.4, 21)
    case 'peak':
      return isBehind
        ? Math.min(0.27, 0.33 * Math.max(0, 1 - Math.abs(x - peakX) / 0.72) ** 1.9)
        : 0.012 + 0.05 * line(3, 22)
    case 'range': {
      const at = x * (isBehind ? 2.3 : 3.7) + line(0, 23) * 4
      const tooth = Math.abs(at - Math.floor(at) - 0.5) * 2 * hash2(seed + 24, Math.floor(at + 0.5))
      return isBehind ? 0.05 + 0.17 * tooth : 0.015 + 0.09 * tooth
    }
    case 'capes': {
      const reach = (isBehind ? 0.12 : 0.3) + hash2(seed + 25, x < 0 ? 0 : 1) * 0.16
      const t = Math.max(0, Math.min(1, (Math.abs(x) - reach) / 0.42))
      const cliff = t > 0 ? 0.012 + 0.03 * line(5, 26) : 0
      return cliff + t * t * (3 - 2 * t) * (isBehind ? 0.12 : 0.2)
    }
    case 'isles': {
      const cell = Math.round(x / 0.36)
      const [at, half, high] = [0, 1, 2].map(n => hash2(seed + 27 + n, cell))
      const t = (x / 0.36 - cell - (at! - 0.5) * 0.4) / (0.16 + half! * 0.3)
      return isBehind ? 0 : Math.sqrt(Math.max(0, 1 - t * t)) * (0.02 + high! * 0.06)
    }
    case 'open':
      return 0
  }
}

export function drawFarLand(press: Press): void {
  const { plan, mood, plain, unit, middle, horizon, wide, tone, layer, spot } = press
  for (const isBehind of plain ? [false] : [true, false]) {
    const ink = isBehind ? mood.far + (mood.skyLow - mood.far) * 0.5 : mood.far
    const mist = (isBehind ? 0.2 : 0.09) * unit
    for (let x = 0; x < wide; x += 1) {
      const at = (x + 0.5 - middle) / unit
      // The land leaves a pass for the light, so that a low sun is still seen.
      const pass = 1 - 0.94 * Math.exp(-(((at - plan.lightX) / (plan.lightSize + 0.09)) ** 2))
      const high = plain
        ? Math.max(farHeight(plan, at, true), farHeight(plan, at, false))
        : farHeight(plan, at, isBehind)
      const top = horizon - high * plan.farHeight * pass * unit
      for (let y = Math.max(0, Math.round(top)); y < horizon; y += 1) {
        const i = y * wide + x
        // Also under a heavy sky the land is darker than what is behind it.
        const shade = Math.min(ink, tone[i]! - 0.6)
        const veil = plain ? 0 : Math.max(0, 1 - (horizon - y) / mist)
        tone[i] = shade + (mood.skyLow - shade) * veil
        layer[i] = FAR
        spot[i] = 0
      }
    }
  }
}

/** Draws the landmark and returns the line it stands on. */
export function drawLandmark(press: Press): number {
  const { plan, mood, unit, middle, horizon } = press
  const foot = Math.round(horizon + plan.foot * unit)
  plan.landmark.draw(
    createBrush(press, {
      x: middle + plan.landmarkX * unit,
      foot,
      unit: unit * plan.scale,
      flip: plan.side,
      random: randomStream(plan.seed + 40),
      tone: mood.land,
    }),
  )
  return foot
}

/** What frames the picture in front, always in the darkest ink and from one side. */
export function drawShore(press: Press): void {
  const { plan, mood, unit, middle, horizon, wide, high } = press
  const brush = createBrush(press, {
    // On a very wide window the shore still reaches the middle part.
    x: middle + plan.shoreSide * Math.min(wide / 2, unit * 1.05),
    foot: high,
    unit,
    flip: -plan.shoreSide,
    random: randomStream(plan.seed + 41),
    tone: mood.shore,
    clear: true,
  })
  const { shape, rock, bar, line, between } = brush
  const out = -wide / unit
  const water = (high - horizon) / unit
  switch (plan.shore) {
    case 'rocks':
      rock([
        out,
        -0.02,
        out,
        0.18,
        0,
        0.16,
        0.09,
        0.17,
        0.17,
        0.11,
        0.26,
        0.09,
        0.43,
        0.03,
        0.5,
        -0.02,
      ])
      rock([0.52, -0.02, 0.55, 0.035, 0.61, 0.03, 0.65, -0.02])
      break
    case 'beach':
      shape(
        [
          out,
          -0.04,
          out,
          0.19,
          ...smooth([0, 0.16, 0.2, 0.13, 0.42, 0.055, 0.68, 0.015, 0.95, -0.04]),
        ],
        { lift: 2.7 },
      )
      shape(
        [
          out,
          -0.04,
          out,
          0.16,
          ...smooth([0, 0.135, 0.2, 0.102, 0.4, 0.03, 0.62, -0.002, 0.8, -0.04]),
        ],
        { lift: 1.7 },
      )
      break
    case 'reeds':
      shape([out, -0.03, out, 0.07, ...smooth([0, 0.055, 0.22, 0.03, 0.4, -0.03])])
      for (let k = 0; k < 26; k += 1) {
        const x = between(0, 1) ** 1.3 * 0.42 - 0.02
        const top = between(0.12, 0.3) * (1 - x * 1.2)
        const lean = between(0.02, 0.09)
        line(x, 0, x + lean * 0.35, top * 0.6, 0.007)
        line(x + lean * 0.35, top * 0.6, x + lean, top, 0.005)
        if (k % 6 === 0) {
          bar(x + lean - 0.006, top - 0.045, 0.013, 0.045)
        }
      }
      break
    case 'boat': {
      const y = water * 0.25
      const hull = [0, 0.058, 0.03, 0.004, 0.06, 0, 0.19, 0, 0.24, 0.012, 0.28, 0.066, 0.2, 0.04]
      bar(0.29, y - 0.012, 0.34, 0.01, { lift: 1.6 })
      shape(place([...hull, 0.07, 0.036], 0.32, y, 1))
      bar(0.4, y + 0.03, 0.012, 0.02, { lift: 1.2 })
      bar(0.48, y + 0.03, 0.012, 0.02, { lift: 1.2 })
      bar(0.27, y - 0.03, 0.014, 0.14)
      break
    }
    case 'stones':
      for (let k = 0; k < 4; k += 1) {
        const x = 0.2 + k * 0.17 + between(0, 0.06)
        const y = water * between(0.12, 0.42)
        const w = between(0.03, 0.065)
        bar(x - w * 1.5, y - 0.008, w * 3, 0.008, { lift: 3 })
        rock([x - w, y, x - w * 0.6, y + w * 0.7, x + w * 0.2, y + w * 0.9, x + w, y], {})
      }
      break
    case 'none':
  }
}
