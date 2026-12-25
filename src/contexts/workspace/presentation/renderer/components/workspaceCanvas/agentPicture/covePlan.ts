// What a seed decides: where things stand and which ones there are, in units of the height. The
// state and the size of the window have no say in it.
import type { Brush } from './coveBrush'
import { hashText, randomStream } from './coveRandom'
import * as built from './landmarksBuilt'
import * as grown from './landmarksGrown'
import * as works from './landmarksWorks'

interface Landmark {
  readonly draw: (brush: Brush) => void
  /** How far from the middle it stands. */
  readonly aside: number
  /** An opening in it, or a place right beside it, where the light may stand. */
  readonly gap?: readonly [x: number, y: number]
  /** It comes in from the side of the picture, or crosses it. */
  readonly crosses?: boolean
}

const LANDMARKS: readonly Landmark[] = [
  { draw: built.lighthouse, aside: 0.17, gap: [-0.17, 0.3] },
  { draw: grown.arch, aside: 0.09, gap: [0.005, 0.115] },
  { draw: works.pier, aside: -0.02, gap: [-0.18, 0.3], crosses: true },
  { draw: grown.needles, aside: 0.13, gap: [0.115, 0.3] },
  { draw: works.sail, aside: 0.13 },
  { draw: built.observatory, aside: 0.12 },
  { draw: grown.spruces, aside: 0.13 },
  { draw: works.viaduct, aside: 0, gap: [0, 0.4], crosses: true },
  { draw: built.ring, aside: 0.1, gap: [0, 0.2] },
  { draw: grown.iceberg, aside: 0.12 },
  { draw: works.crane, aside: 0.1, gap: [-0.12, 0.25], crosses: true },
  { draw: built.gate, aside: 0.08, gap: [0, 0.19] },
  { draw: works.bridge, aside: 0, gap: [0.02, 0.31], crosses: true },
  { draw: built.windmill, aside: 0.14 },
  { draw: built.mount, aside: 0.08 },
  { draw: grown.basalt, aside: 0.1 },
  { draw: grown.tree, aside: 0.12, gap: [-0.2, 0.3] },
  { draw: grown.pines, aside: 0.12 },
  { draw: works.junk, aside: 0.12 },
  { draw: grown.palms, aside: 0.11, gap: [0, 0.18] },
  { draw: built.pagoda, aside: 0.14 },
  { draw: works.turbines, aside: 0.08, gap: [-0.08, 0.2] },
]

/** A stamp shows its landmark larger, and everything a little further apart. */
const STAMP = { scale: 1.3, spread: 1.1 }

export type CovePlan = ReturnType<typeof planCove>

export function planCove(seed: string, isStamp = false) {
  const hash = hashText(seed)
  const random = randomStream(hash)
  const between = (from: number, to: number): number => from + random() * (to - from)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
  const landmark = LANDMARKS[hash % LANDMARKS.length]!
  const { gap, crosses = false } = landmark
  const { scale: larger, spread } = isStamp ? STAMP : { scale: 1, spread: 1 }
  /** The side of the picture the landmark leans to. */
  const side = random() < 0.5 ? 1 : -1
  const scale = between(0.86, 1) * larger
  const foot = between(crosses ? 0.04 : 0.02, 0.09)
  const landmarkX = side * (landmark.aside + (crosses ? 0 : between(0, 0.05))) * spread
  const isInGap = gap !== undefined && random() < 0.6
  const [besideX, besideY] = [-side * between(0.14, 0.33) * spread, between(0.16, 0.31)]
  const lightX = isInGap ? landmarkX + side * gap[0] * scale : besideX
  return {
    seed: hash,
    landmark,
    side,
    scale,
    /** How far below the horizon the landmark stands: near things stand lower. */
    foot,
    landmarkX,
    lightX,
    lightY: isInGap ? gap[1] * scale - foot : besideY,
    lightSize: between(0.055, isInGap ? 0.08 : 0.1),
    /** A thin band of haze across the light. */
    isVeiled: random() < 0.35,
    // Low enough for the words that lie on the top of the picture.
    horizon: between(0.6, 0.7),
    far: pick(['open', 'hills', 'peak', 'range', 'capes', 'isles'] as const),
    farHeight: between(0.65, 1.35),
    // The light stands between the peak and the landmark.
    peakX: lightX - side * between(0.36, 0.5),
    shore: pick(['none', 'rocks', 'beach', 'reeds', 'boat', 'stones'] as const),
    shoreSide: random() < 0.7 ? -side : side,
    clouds: Math.floor(random() * 4),
    birds: random() < 0.45 ? 2 + Math.floor(random() * 3) : 0,
    swell: random(),
  }
}
