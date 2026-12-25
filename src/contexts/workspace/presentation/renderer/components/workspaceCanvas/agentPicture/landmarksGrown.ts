// Landmarks: rock, ice and trees.
import { place, smooth, type Brush } from './coveBrush'

export function arch(b: Brush): void {
  const cliff = [-0.31, 0, -0.29, 0.13, -0.25, 0.23, -0.19, 0.305, -0.07, 0.35, 0.08, 0.34]
  const hole = [0.135, 0, 0.14, 0.09, 0.1, 0.18, 0.03, 0.225, -0.05, 0.215, -0.105, 0.15]
  const holes = [smooth([...hole, -0.125, 0.07, -0.125, 0])]
  if (b.chance(0.4)) {
    holes.push(smooth([-0.17, 0, -0.175, 0.07, -0.2, 0.11, -0.235, 0.075, -0.24, 0]))
  }
  b.rock([...cliff, 0.17, 0.29, 0.22, 0.2, 0.24, 0.1, 0.27, 0], { round: 1.1 }, ...holes)
  b.rock([0.32, 0, 0.335, 0.09, 0.36, 0.13, 0.385, 0.08, 0.4, 0])
}

export function needles(b: Brush): void {
  const needle = [-1, 0, -0.8, 0.3, -0.6, 0.7, -0.45, 0.93, 0.15, 1, 0.5, 0.9, 0.7, 0.55, 0.88, 0.2]
  const stack = (x: number, width: number, height: number): void =>
    b.rock(place([...needle, 1, 0], x, 0, width, height), { round: 1.3 })
  stack(b.between(0.19, 0.23), 0.05, b.between(0.15, 0.3))
  stack(0, b.between(0.075, 0.1), b.between(0.38, 0.45))
  if (b.chance(0.7)) {
    stack(-0.17, 0.045, b.between(0.08, 0.2))
  }
}

export function spruces(b: Brush): void {
  const count = 3 + Math.floor(b.between(0, 5))
  const half = 0.13 + count * 0.034
  const tallest = b.between(-0.7, 0.7)
  const island = [-1, 0, -0.84, 0.035, -0.45, 0.06, 0.1, 0.07, 0.55, 0.05, 0.86, 0.025, 1, 0]
  b.rock(place(island, 0, 0, half, 1))
  for (let k = 0; k < count; k += 1) {
    const at = (k / (count - 1)) * 2 - 1
    const x = at * half * 0.7 + b.between(-0.014, 0.014)
    const y = 0.05 - Math.abs(at) * 0.018
    const high = (0.36 - Math.abs(at - tallest) * 0.15) * b.between(0.8, 1.08)
    b.bar(x - 0.005, y - 0.01, 0.01, high * 0.3)
    for (let tier = 0; tier < 5; tier += 1) {
      const wide = high * 0.23 * (1 - tier / 5.6)
      const branch = [-1, 0, -0.2, 0.85, 0, 1, 0.2, 0.85, 1, 0]
      b.shape(place(branch, x, y + high * (0.12 + tier * 0.164), wide, high * 0.28), { round: 0.7 })
    }
  }
}

/** Pines with flat crowns, bent by the wind. */
export function pines(b: Brush): void {
  const lean = b.between(0.03, 0.09)
  b.rock([-0.33, 0, -0.31, 0.05, -0.22, 0.08, -0.08, 0.075, 0.06, 0.05, 0.2, 0.035, 0.27, 0])
  const pine = (x: number, y: number, h: number, bend: number): void => {
    b.line(x, y, x + bend * 0.4, y + h * 0.5, 0.022)
    b.line(x + bend * 0.4, y + h * 0.5, x + bend, y + h, 0.014)
    b.oval(x + bend, y + h, h * 0.34, h * 0.095, { round: 0.8 })
    b.oval(x + bend * 0.2 - h * 0.2, y + h * 0.78, h * 0.25, h * 0.075, { round: 0.8 })
    b.oval(x + bend * 1.2 + h * 0.2, y + h * 0.66, h * 0.24, h * 0.07, { round: 0.8 })
  }
  pine(b.between(-0.23, -0.16), 0.07, b.between(0.29, 0.36), lean)
  if (b.chance(0.75)) {
    pine(b.between(-0.02, 0.05), 0.055, b.between(0.17, 0.25), lean * 0.7)
  }
  if (b.chance(0.5)) {
    pine(0.16, 0.035, 0.13, lean * 0.4)
  }
}

/** One old tree on a rock of its own. */
export function tree(b: Brush): void {
  b.rock([-0.17, 0, -0.13, 0.04, -0.04, 0.062, 0.06, 0.05, 0.13, 0.03, 0.17, 0])
  const trunk = [-0.035, 0.05, -0.015, 0.13, 0.03, 0.2, 0.05, 0.28, 0.075, 0.28, 0.055, 0.19]
  b.shape(smooth([...trunk, 0.022, 0.12, 0.02, 0.05]))
  b.line(0.03, 0.2, -0.07, 0.29, 0.013)
  for (const [x, y, rx, ry] of [
    [-0.09, 0.3, 0.105, 0.045],
    [0.12, 0.29, 0.125, 0.05],
    [0, 0.345, 0.13, 0.055],
    [0.1, 0.38, 0.085, 0.04],
    [-0.02, 0.4, 0.07, 0.035],
  ] as const) {
    b.oval(x + b.between(-0.02, 0.02), y, rx * b.between(0.85, 1.15), ry, { round: 0.9, lift: 0.2 })
  }
}

export function palms(b: Brush): void {
  const lean = b.between(0.06, 0.13)
  b.shape(smooth([-0.3, 0, -0.2, 0.03, -0.02, 0.05, 0.16, 0.035, 0.3, 0]), {
    round: 0.6,
    lift: 0.4,
  })
  const palm = (x: number, high: number, bend: number): void => {
    const [topX, topY] = [x + bend, 0.035 + high]
    b.line(x, 0.03, x + bend * 0.25, 0.035 + high * 0.42, 0.018)
    b.line(x + bend * 0.25, 0.035 + high * 0.42, topX, topY, 0.014)
    const long = 0.1 + high * 0.13
    // Each leaf rises a little and then hangs.
    for (const [out, up] of [
      [-1, 0.1],
      [-0.8, 0.5],
      [-0.3, 0.75],
      [0.35, 0.75],
      [0.85, 0.5],
      [1, 0.1],
    ] as const) {
      const leaf = [0, 0, out * 0.5, up, out, up - 0.75, out * 0.45, up - 0.24]
      b.shape(place(smooth(leaf), topX, topY, long), { round: 0.3 })
    }
  }
  palm(0.03, b.between(0.28, 0.34), lean)
  palm(-0.04, b.between(0.19, 0.25), -lean)
}

/** Ice is the one land as light as the sky behind it. */
export function iceberg(b: Brush): void {
  const [near, away] = b.isLitInside ? [1.2, -1.7] : [-1.7, 1.2]
  const [left, right] = [b.between(0.34, 0.43), b.between(0.2, 0.31)]
  const face = [-0.36, 0, -0.33, 0.07, -0.25, 0.11, -0.19, left * 0.64, -0.1, left * 0.9]
  const saddle = [-0.03, left, 0.04, left * 0.72, 0.1, right * 0.9]
  const back = [0.17, right, 0.24, right * 0.6, 0.32, 0.1, 0.36, 0]
  b.shape([...face, ...saddle, ...back], { lift: b.haze - 0.6 })
  b.shape([...face, -0.13, 0.2, -0.2, 0.08, -0.17, 0], { lift: b.haze + near })
  b.shape([...saddle, 0.05, 0.12, 0.09, 0, -0.03, 0, -0.01, 0.16], { lift: b.haze + away })
  b.shape([...back, 0.22, 0, 0.2, 0.1, 0.14, right * 0.62], { lift: b.haze + away })
  b.shape([0.42, 0, 0.44, 0.045, 0.49, 0.05, 0.52, 0], { lift: b.haze - 0.6 })
}

/** Columns of basalt like the pipes of an organ. */
export function basalt(b: Brush): void {
  const wide = Math.max(0.052, b.dot * 2)
  const middle = b.between(-0.08, 0.05)
  const spread = b.between(0.16, 0.24)
  for (let x = -8 * wide; x < 0.45; x += wide) {
    const high = 0.04 + 0.35 * Math.exp(-(((x - middle) / spread) ** 2)) + b.between(-0.035, 0.035)
    b.shape(place([0, 0, 0, 1, 0.35, 1.06, 1, 1, 1, 0], x, 0, wide, high), { round: 1.6 })
  }
}
