// Landmarks: buildings.
import { arc, place, smooth, type Brush } from './coveBrush'

const MOUND = smooth([-0.4, 0, -0.26, 0.05, -0.08, 0.075, 0.1, 0.07, 0.27, 0.04, 0.4, 0])

export function lighthouse(b: Brush): void {
  const top = b.between(0.32, 0.38)
  if (b.chance(0.5)) {
    b.rock([-0.1, 0, -0.07, 0.05, 0.08, 0.06, 0.14, 0.04, 2, 0.05, 2, -0.02, -0.1, -0.02])
  } else {
    b.rock([-0.24, 0, -0.19, 0.04, -0.04, 0.085, 0.07, 0.08, 0.14, 0.045, 0.22, 0.02, 0.25, 0])
    b.house(0.055, 0.06, 0.1, 0.05)
  }
  const tower = (from: number, to: number, lift: number): void => {
    const [low, high] = [from, to].map(y => 0.046 - (0.02 * (y - 0.05)) / (top - 0.05))
    b.shape([-low!, from, -high!, to, high!, to, low!, from], { round: 1.2, lift })
  }
  tower(0.05, top, 0.2)
  if (!b.plain) {
    const band = (top - 0.05) / (b.chance(0.5) ? 3 : 5)
    for (let y = 0.05 + band; y + band < top; y += band * 2) {
      tower(y, y + band, 1.8)
    }
  }
  b.bar(-0.046, top, 0.092, 0.014)
  b.bar(-0.023, top + 0.013, 0.046, 0.046)
  b.bar(-0.012, top + 0.016, 0.026, 0.034, { lamp: true })
  b.shape([-0.036, top + 0.054, 0, top + 0.104, 0.036, top + 0.054])
}

export function observatory(b: Brush): void {
  const r = b.between(0.125, 0.155)
  const wall = b.between(0.06, 0.1)
  const y = 0.06 + wall
  b.shape(MOUND, { round: 0.5 })
  b.bar(-r, 0.06, r * 2, wall, { round: 0.9, lift: 0.3 })
  b.bar(-r - 0.013, y, r * 2 + 0.026, 0.016)
  b.shape(arc(0, y + 0.014, r, 0, Math.PI), { round: 1.5, lift: 0.5 })
  if (!b.plain) {
    const slit = [0.09, 0, 0.16, 0.55, 0.09, 1, 0.33, 0.95, 0.43, 0.55, 0.36, 0]
    b.shape(place(slit, 0, y + 0.014, r))
    b.house(r + 0.05, 0.05, 0.09, 0.05)
  }
}

export function ring(b: Brush): void {
  const out = b.between(0.2, 0.235)
  const inside = out - b.between(0.042, 0.062)
  // Some rings have lost a piece.
  const lost = b.chance(0.4) ? 0.4 : 0
  const from = b.between(0.5, 2.4) + lost
  const to = from + 2 * Math.PI - lost * 2
  const y = out * 0.88
  b.shape([...arc(0, y, out, from, to, 44), ...arc(0, y, inside, to, from, 44)], {
    round: 1.3,
    lift: 0.2,
  })
  b.rock([-0.2, 0, -0.11, 0.024, 0.08, 0.028, 0.21, 0])
}

export function gate(b: Brush): void {
  const high = b.between(0.28, 0.34)
  const isWhole = b.chance(0.4)
  const other = isWhole ? high : high * b.between(0.55, 0.8)
  b.rock([-0.32, 0, -0.24, 0.028, 0.22, 0.03, 0.32, 0])
  b.bar(-0.19, 0.02, 0.076, high, { round: 1.2 })
  b.bar(0.114, 0.02, 0.076, other, { round: 1.2 })
  const roof = isWhole ? [0.225, 0, 0.225, 0.075] : [0.03, 0, 0.055, 0.02, 0.02, 0.04, 0.045, 0.08]
  b.shape(place([-0.225, 0.075, -0.225, 0, ...roof], 0, high + 0.02, 1), { round: 0.4 })
  if (!isWhole) {
    b.rock([0.1, other + 0.018, 0.11, other + 0.05, 0.15, other + 0.07, 0.2, other + 0.018])
    b.rock([-0.06, 0.028, -0.045, 0.08, 0.035, 0.06, 0.05, 0.028])
  }
}

export function windmill(b: Brush): void {
  b.shape(MOUND, { round: 0.5 })
  b.shape([-0.07, 0.05, -0.04, 0.27, 0.04, 0.27, 0.07, 0.05], { round: 1.4, lift: 0.3 })
  b.shape(arc(0, 0.265, 0.048, 0, Math.PI))
  const turn = b.between(0.2, 1.4)
  for (let k = 0; k < 4; k += 1) {
    const [x, y] = [Math.cos(turn + (k * Math.PI) / 2), Math.sin(turn + (k * Math.PI) / 2)]
    const at = (along: number, aside: number): number[] => [
      x * along - y * aside,
      0.285 + y * along + x * aside,
    ]
    b.shape([...at(0.05, 0), ...at(0.05, 0.04), ...at(0.22, 0.045), ...at(0.22, 0)], { lift: 0.9 })
    b.line(0, 0.285, x * 0.225, 0.285 + y * 0.225, 0.012)
  }
}

/** An island that is a town, with one spire. */
export function mount(b: Brush): void {
  b.rock([-0.36, 0, -0.3, 0.045, -0.22, 0.075, -0.13, 0.14, -0.05, 0.18, 0.07, 0.18, 0.14, 0.13])
  b.rock([-0.05, 0.18, 0.07, 0.18, 0.14, 0.13, 0.23, 0.07, 0.32, 0.035, 0.37, 0, -0.36, 0])
  for (const [x, y, width, height] of [
    [-0.27, 0.045, 0.07, 0.045],
    [0.19, 0.04, 0.075, 0.05],
    [-0.18, 0.08, 0.08, 0.06],
    [0.1, 0.09, 0.085, 0.055],
    [-0.1, 0.15, 0.2, 0.05],
  ] as const) {
    b.house(x, y, width, height)
  }
  const spire = b.between(0.42, 0.5)
  b.bar(-0.026, 0.2, 0.052, spire - 0.35, { round: 1.3, lift: 0.4 })
  b.shape([-0.034, spire - 0.152, 0, spire, 0.034, spire - 0.152])
}

export function pagoda(b: Brush): void {
  const floors = b.chance(0.5) ? 5 : 3
  const step = floors === 5 ? 0.067 : 0.095
  b.rock([-0.3, 0, -0.25, 0.03, -0.13, 0.05, 0.12, 0.05, 0.24, 0.025, 0.3, 0])
  for (let k = 0; k < floors; k += 1) {
    const y = 0.045 + k * step
    const half = (floors === 5 ? 0.06 : 0.075) * (1 - k * (floors === 5 ? 0.12 : 0.18))
    const eave = half + 0.048
    b.bar(-half, y, half * 2, step, { round: 1.3, lift: 0.7 })
    const [low, top] = [y + step * 0.56, y + step * 1.06]
    b.shape([-eave, low + step * 0.12, -half, low, half, low, eave, low + step * 0.12, half, top])
    b.shape([-eave, low + step * 0.12, half, low, half, top, -half, top])
  }
  b.line(0, 0.04 + floors * step, 0, 0.13 + floors * step, 0.013)
}
