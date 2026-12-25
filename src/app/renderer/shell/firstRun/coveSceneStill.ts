import { STILL_TIME, type CoveScenePalette, type CoveSceneSize } from './coveScene'

const HORIZON = 0.655

const fract = (value: number): number => value - Math.floor(value)
const mix = (from: number, to: number, amount: number): number => from + (to - from) * amount
const smoothstep = (from: number, to: number, value: number): number => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

function hash(x: number, y: number): number {
  const px = fract(x * 0.1031)
  const py = fract(y * 0.103)
  const shift = px * (py + 33.33) + py * (px + 33.33)
  return fract((px + shift + (py + shift)) * (px + shift))
}

function noise(x: number, y: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = (x - ix) * (x - ix) * (3 - 2 * (x - ix))
  const fy = (y - iy) * (y - iy) * (3 - 2 * (y - iy))
  return mix(
    mix(hash(ix, iy), hash(ix + 1, iy), fx),
    mix(hash(ix, iy + 1), hash(ix + 1, iy + 1), fx),
    fy,
  )
}

function fbm(x: number, y: number): number {
  return (
    0.5 * noise(x, y) +
    0.27 * noise(x * 2.03 + 7, y * 2.03 + 7) +
    0.15 * noise(x * 4.1 + 3, y * 4.1 + 3) +
    0.08 * noise(x * 8.3, y * 8.3)
  )
}

/** Ordered dither thresholds of a 16 by 16 tile, the shader's `bayer`. */
const BAYER = Float64Array.from({ length: 256 }, (_, index) => {
  let x = index & 15
  let y = index >> 4
  let threshold = 0
  let weight = 0.25
  for (let level = 0; level < 4; level += 1) {
    const a = x & 1
    const b = y & 1
    threshold += weight * (a === b ? a : a === 1 ? 2 : 3)
    weight *= 0.25
    x >>= 1
    y >>= 1
  }
  return threshold
})

/** Distance of the rock's edge by angle, `EDGE_STEPS` steps to each side: noise the cells share. */
const EDGE_STEPS = 4096
const ROCK_EDGE = Float64Array.from({ length: EDGE_STEPS * 2 + 1 }, (_, index) => {
  const angle = (index / EDGE_STEPS - 1) * Math.PI
  return (
    0.69 +
    0.05 * Math.sin(angle * 2 + 0.6) +
    0.085 * (fbm(angle * 2.6 + 5, 2) - 0.5) +
    0.02 * (noise(angle * 19, 4) - 0.5)
  )
})

interface Tone {
  /** Light on dark water, and ink on paper: see the shader. */
  light: number
  ink: number
  /** How bare the sun leaves the paper. */
  sun: number
  /** Where the point's colour sits: deep to light, then light to pale. */
  warmth: number
  bloom: number
  /** Rock is lit a little less than water. */
  shade: number
}

/** The scene at (x, y), x centred and y 0 to 1 downwards, both in window heights. */
function sampleCove(x: number, y: number, aspect: number, tone: Tone): void {
  tone.shade = 1
  // The rock covers sky and sea, so it is decided first and the rest is only worked out in view.
  const qx = (x * 1.6) / aspect - 0.03
  const qy = y - 0.8
  const angle = Math.atan2(qx, -qy)
  const radius = Math.sqrt(qx * qx * 0.7396 + qy * qy)
  const depth = radius - ROCK_EDGE[Math.round((angle / Math.PI + 1) * EDGE_STEPS)]!
  if (depth > 0) {
    const strata = fbm(angle * 5, radius * 13)
    tone.light =
      (0.5 * Math.exp(-depth * 26) + 0.13 * Math.exp(-depth * 5)) *
      (0.35 + 1.2 * strata) *
      (1 - 0.75 * smoothstep(0, 0.16, y - 0.8))
    tone.ink = (0.62 * Math.exp(-depth * 18) + 0.26 * Math.exp(-depth * 3)) * (0.45 + 1.1 * strata)
    tone.sun = 0
    tone.warmth = Math.exp(-depth * 30) * 0.8
    tone.bloom = 0
    tone.shade = 0.85
    return
  }
  if (y < HORIZON) {
    const distance = Math.sqrt((x * 0.62) ** 2 + (y - HORIZON) ** 2)
    const glow = 0.92 * Math.exp(-distance * 7.5) + 0.26 * Math.exp(-distance * 2.6)
    const haze = fbm(x * 3 + STILL_TIME * 0.01, y * 11) - 0.45
    tone.light = glow + 0.1 * haze * smoothstep(0, 0.5, y)
    tone.ink = 0.13 * (1 - smoothstep(0, 0.4, glow)) + 0.1 * haze
    tone.sun = glow
    tone.warmth = smoothstep(0.05, 0.45, tone.light)
    tone.bloom = smoothstep(0.55, 0.95, tone.light)
    return
  }
  const near = y - HORIZON
  const z = 1 / (near + 0.006)
  const swell = fbm(x * z * 0.55, z * 1.5 + STILL_TIME * 0.35)
  const ripple = noise(x * z * 1.7, z * 4.2 - STILL_TIME * 0.5)
  const path = Math.exp(-((x / (0.05 + near * 0.75)) ** 2))
  const distant = Math.exp(-near * 5)
  const shore = distant * Math.exp(-Math.abs(x) * 2.2)
  const glints = path * (0.15 + 1.25 * smoothstep(0.4, 0.72, 0.6 * swell + 0.4 * ripple))
  tone.light =
    glints * mix(0.62, 1, distant) +
    0.16 * smoothstep(0.45, 0.75, swell) * mix(0.5, 1, distant) +
    0.2 * shore
  tone.ink =
    (0.1 + 0.4 * smoothstep(0.4, 0.72, swell)) *
    (1 - Math.min(1, 1.4 * glints)) *
    (0.35 + 0.65 * smoothstep(0, 0.5, Math.abs(x) + near * 0.4))
  tone.sun = glints + 0.3 * shore
  tone.warmth = smoothstep(0.08, 0.55, tone.light)
  tone.bloom = smoothstep(0.6, 1, tone.light)
}

/** Little-endian RGBA, the byte order of every platform the app runs on. */
const packed = (red: number, green: number, blue: number): number =>
  (255 << 24) |
  (Math.min(255, blue * 255 + 0.5) << 16) |
  (Math.min(255, green * 255 + 0.5) << 8) |
  Math.min(255, red * 255 + 0.5)

/**
 * The scene of `coveSceneShader` as one still picture, for a machine without a GPU. The same maths,
 * cell by cell: change both together.
 */
export function renderCoveStill(
  { width, height, cell, point }: CoveSceneSize,
  palette: CoveScenePalette,
): Uint32Array<ArrayBuffer> {
  const pixels = new Uint32Array(width * height)
  const aspect = width / height
  const [groundR, groundG, groundB] = palette.ground
  const [deepR, deepG, deepB] = palette.deep
  const [lightR, lightG, lightB] = palette.light
  const [paleR, paleG, paleB] = palette.pale
  const calmWidth = Math.min(110, (width / cell) * 0.32)
  const tone: Tone = { light: 0, ink: 0, sun: 0, warmth: 0, bloom: 0, shade: 1 }
  for (let row = 0; row * cell < height; row += 1) {
    const top = row * cell
    const bottom = Math.min(height, top + cell)
    const y = ((row + 0.5) * cell) / height
    const calmY = ((y - 0.375) * height) / cell / 50
    for (let column = 0; column * cell < width; column += 1) {
      const left = column * cell
      const right = Math.min(width, left + cell)
      const x = ((column + 0.5) * cell - width / 2) / height
      sampleCove(x, y, aspect, tone)
      const calmX = (x * height) / cell / calmWidth
      const hush = 1 - Math.min(1, 1.25 * Math.exp(-(calmX * calmX + calmY * calmY) * 1.1))
      const threshold = BAYER[((row & 15) << 4) | (column & 15)]! + 0.004
      const strength = (palette.paper ? tone.ink : tone.light) * hush
      const on = smoothstep(0, 0.05, strength - threshold)
      let seam: number
      let dot: number
      if (palette.paper) {
        const bare = Math.min(1, tone.sun)
        const r = mix(groundR, paleR, bare)
        const g = mix(groundG, paleG, bare)
        const b = mix(groundB, paleB, bare)
        const dense = smoothstep(0.08, 0.5, strength)
        seam = packed(r, g, b)
        dot = packed(
          mix(r, mix(lightR, deepR, dense), on),
          mix(g, mix(lightG, deepG, dense), on),
          mix(b, mix(lightB, deepB, dense), on),
        )
      } else {
        const tintR = mix(mix(deepR, lightR, tone.warmth), paleR, tone.bloom) * tone.shade
        const tintG = mix(mix(deepG, lightG, tone.warmth), paleG, tone.bloom) * tone.shade
        const tintB = mix(mix(deepB, lightB, tone.warmth), paleB, tone.bloom) * tone.shade
        const haze = strength * strength * 0.1
        const r = groundR + tintR * haze
        const g = groundG + tintG * haze
        const b = groundB + tintB * haze
        const lit = mix(0.55, 1, strength)
        seam = packed(r, g, b)
        dot = packed(mix(r, tintR * lit, on), mix(g, tintG * lit, on), mix(b, tintB * lit, on))
      }
      for (let py = top; py < bottom; py += 1) {
        const line = py * width
        const pointEnd = py - top < point ? left + point : left
        for (let px = left; px < right; px += 1) {
          pixels[line + px] = px < pointEnd ? dot : seam
        }
      }
    }
  }
  return pixels
}
