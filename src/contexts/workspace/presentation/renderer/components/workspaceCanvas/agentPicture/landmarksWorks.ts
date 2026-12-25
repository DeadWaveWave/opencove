// Landmarks: poles, spans and ships.
import { arc, place, smooth, type Brush } from './coveBrush'

export function pier(b: Brush): void {
  const hasHut = b.chance(0.6)
  const gap = Math.max(0.085, b.dot * 5)
  for (let x = 0; x < 2; x += gap) {
    b.bar(x, -0.035, 0.016, 0.115)
  }
  b.bar(-0.03, 0.078, 2.2, 0.022, { round: 0.2 })
  const rail = hasHut ? 0.34 : 0.1
  if (!b.plain) {
    for (let x = rail; x < 2; x += 0.17) {
      b.bar(x, 0.09, 0.008, 0.05)
    }
    b.line(rail, 0.138, 2, 0.138, 0.008)
    b.bar(-0.13, -0.03, 0.014, 0.12)
  }
  const lamp = (x: number, high: number): void => {
    b.line(x, 0.09, x, high, 0.014)
    b.line(x, high - 0.005, x - 0.07, high - 0.005, 0.013)
    b.shape([x - 0.095, high - 0.035, x - 0.07, high - 0.008, x - 0.045, high - 0.035])
    b.bar(x - 0.085, high - 0.072, 0.03, 0.036, { lamp: true })
  }
  lamp(0.02, b.between(0.32, 0.38))
  if (hasHut) {
    b.house(0.13, 0.095, 0.15, 0.09)
  } else {
    lamp(0.4, 0.29)
    lamp(0.78, 0.29)
  }
}

export function sail(b: Brush): void {
  const sloop = (x: number, y: number, size: number): void => {
    const sew = (outline: number[]): void =>
      b.shape(place(smooth(outline), x, y, size), { round: 1.4, lift: 1.5 })
    b.line(x, y + 0.02 * size, x, y + 0.46 * size, 0.011 * size)
    sew([0.014, 0.085, 0.016, 0.45, 0.075, 0.33, 0.13, 0.2, 0.165, 0.08])
    sew([-0.014, 0.4, -0.075, 0.26, -0.165, 0.09, -0.016, 0.1])
    const hull = [-0.17, 0.062, -0.12, 0.005, 0, -0.008, 0.13, 0.005, 0.19, 0.07, 0, 0.045]
    b.shape(place(smooth(hull), x, y, size))
  }
  if (b.chance(0.5)) {
    sloop(b.between(0.24, 0.32), 0.03, 0.42)
  }
  sloop(0, 0, b.between(0.88, 1.05))
}

/** Two battened sails on a high stern. */
export function junk(b: Brush): void {
  const cloth = { round: 1.4, lift: 1.3 }
  b.line(-0.05, 0.03, -0.05, 0.43, 0.011)
  b.line(0.13, 0.03, 0.13, 0.33, 0.011)
  b.shape(
    smooth([-0.135, 0.1, -0.125, 0.3, -0.06, 0.41, 0.02, 0.385, 0.055, 0.25, 0.06, 0.1]),
    cloth,
  )
  b.shape(smooth([0.085, 0.1, 0.09, 0.24, 0.13, 0.31, 0.18, 0.285, 0.205, 0.18, 0.205, 0.1]), cloth)
  for (let k = 0; k < 5; k += 1) {
    b.line(-0.13, 0.15 + k * 0.05, 0.05, 0.143 + k * 0.053, 0.007)
    if (k < 3) {
      b.line(0.09, 0.15 + k * 0.05, 0.2, 0.143 + k * 0.053, 0.007)
    }
  }
  const keel = [-0.2, 0.07, -0.15, 0.005, 0.02, -0.01, 0.19, 0.01, 0.26, 0.105]
  b.shape(smooth([...keel, 0.12, 0.055, -0.08, 0.045]))
}

export function viaduct(b: Brush): void {
  const bay = Math.max(b.between(0.155, 0.2), b.dot * 7)
  const high = b.between(0.24, 0.31)
  for (let x = -9.5 * bay; x < 2; x += bay) {
    b.shape([x - 0.02, -0.02, x - 0.016, high, x + 0.016, high, x + 0.02, -0.02], { round: 0.8 })
    b.shape([x, high, ...arc(x + bay / 2, high - 0.1, bay * 0.42, Math.PI, 0, 10), x + bay, high])
  }
  b.bar(-2, high - 0.006, 4, 0.024, { lift: 0.4 })
  if (!b.plain && b.chance(0.6)) {
    const train = b.between(-0.3, -0.12)
    for (let k = 0; k < 4; k += 1) {
      b.bar(train + k * 0.088, high + 0.024, 0.078, 0.036, { round: 0.2, lift: 0.3 })
    }
    b.bar(train + 0.355, high + 0.024, 0.07, 0.03)
    b.bar(train + 0.36, high + 0.05, 0.028, 0.02)
    b.bar(train + 0.402, high + 0.05, 0.012, 0.032)
  }
}

export function crane(b: Brush): void {
  const reach = b.between(-0.36, -0.3)
  const top = b.between(0.42, 0.48)
  const load = b.between(0.12, 0.24)
  b.bar(0.02, -0.02, 2, 0.07, { round: 0.2 })
  b.line(0.07, 0.04, 0.1, 0.25, 0.015)
  b.line(0.25, 0.04, 0.22, 0.25, 0.015)
  b.line(0.085, 0.15, 0.225, 0.25, 0.008)
  b.bar(0.075, 0.245, 0.17, 0.02)
  b.bar(0.09, 0.265, 0.11, 0.06, { round: 0.6 })
  b.line(0.17, 0.32, 0.15, 0.48, 0.014)
  b.line(0.1, 0.315, reach, top, 0.016)
  b.line(0.15, 0.478, reach, top + 0.004, 0.006)
  b.line(0.15, 0.478, 0.33, 0.33, 0.006)
  b.line(0.16, 0.315, 0.34, 0.33, 0.015)
  b.bar(0.29, 0.285, 0.055, 0.045)
  b.line(reach + 0.002, top, reach + 0.002, load + 0.045, 0.007)
  b.bar(reach - 0.03, load, 0.066, 0.045)
  for (let k = b.chance(0.5) ? 2 : 1; k >= 0; k -= 1) {
    b.bar(0.4 + k * 0.05, 0.05 + k * 0.05, 0.13, 0.047, { lift: 0.7 - k * 0.3 })
  }
}

export function bridge(b: Brush): void {
  const span = b.between(0.21, 0.27)
  const high = b.between(0.34, 0.41)
  const cable = (x: number): number => {
    const out = Math.abs(x) - span
    return out < 0 ? 0.14 + (high - 0.14) * (x / span) ** 2 : Math.max(0.1, high - out * 0.62)
  }
  for (let k = -14; k <= 14; k += 1) {
    const x = k * span * 0.2
    b.line(x, 0.1, x, cable(x), 0.004, { lift: 0.8 })
  }
  for (let x = -0.66; x < 0.66; x += 0.03) {
    b.line(x, cable(x), x + 0.03, cable(x + 0.03), 0.012)
  }
  b.bar(-2, 0.092, 4, 0.024)
  for (const x of [-span, span]) {
    b.bar(x - 0.027, -0.03, 0.016, high + 0.045)
    b.bar(x + 0.011, -0.03, 0.016, high + 0.045)
    for (const y of [0.17, 0.27, high - 0.01]) {
      b.bar(x - 0.027, y, 0.054, 0.014)
    }
    b.bar(x - 0.045, -0.035, 0.09, 0.04)
  }
}

export function turbines(b: Brush): void {
  const turbine = (x: number, foot: number, high: number, lift: number): void => {
    const top = foot + high
    const turn = b.between(0, 2.1)
    const [low, thin] = [Math.max(high * 0.026, b.dot / 2), Math.max(high * 0.013, b.dot / 2)]
    b.shape([x - low, foot, x - thin, top, x + thin, top, x + low, foot], { lift })
    for (let k = 0; k < 3; k += 1) {
      const [dx, dy] = [Math.cos(turn + k * 2.0944), Math.sin(turn + k * 2.0944)]
      const blade = [0, -0.02, 0.14, -0.036, 0.52, 0, 0.1, 0.022]
      const outline = [0, 2, 4, 6].flatMap(i => {
        const [along = 0, aside = 0] = blade.slice(i, i + 2)
        return [x + (dx * along - dy * aside) * high, top + (dy * along + dx * aside) * high]
      })
      b.shape(outline, { lift })
      b.line(x, top, x + dx * high * 0.46, top + dy * high * 0.46, 0.01, { lift })
    }
  }
  turbine(0.29, 0.035, b.between(0.13, 0.17), 1.2)
  turbine(-0.2, 0.025, b.between(0.17, 0.22), 0.8)
  turbine(0.08, 0, b.between(0.28, 0.33), 0)
}
