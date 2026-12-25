// The five moods. The state of an agent is the light over its place. A mood changes the inks, the
// height of the light and what shines, never the land.

export type CoveState = 'working' | 'waiting' | 'finished' | 'failed' | 'idle'
export type CoveTheme = 'dark' | 'light'

export interface CoveMood {
  /** Eight inks from dark to light. A tone is a number from 0 to 7, dithered between two inks. */
  readonly inks: readonly number[]
  /** The ink of the light itself and that of its glitter on the water. */
  readonly light: number
  readonly glint: number
  /** Where the light stands, as a share of its place at night. 0: there is none. */
  readonly height: number
  /** How much paler the sky is around the light, and how far that reaches. */
  readonly glow: number
  readonly reach: number
  readonly glitter: number
  /** The sky at the top and above the water. A high curve keeps it dark until near the water. */
  readonly skyTop: number
  readonly skyLow: number
  readonly skyCurve: number
  readonly cloud: number
  readonly stars: boolean
  readonly far: number
  readonly land: number
  /** The side of the land that looks at the light. */
  readonly sunny: number
  readonly shore: number
  readonly waterFar: number
  readonly waterNear: number
}

const ink = (code: string): number => {
  const rgb = Number.parseInt(code, 16)
  return (0xff000000 | ((rgb & 0xff) << 16) | (rgb & 0xff00) | (rgb >> 16)) >>> 0
}

type Air = Pick<CoveMood, 'height' | 'glow' | 'reach' | 'glitter' | 'cloud'> & {
  sky: readonly [top: number, low: number, curve: number]
  stars?: boolean
}

/** `colours`: the eight inks, the light and its glitter. */
function mood(theme: CoveTheme, colours: string, air: Air): CoveMood {
  const inks = colours.split(' ').map(ink)
  const [skyTop, skyLow, skyCurve] = air.sky
  const night = theme === 'dark'
  return {
    stars: false,
    ...air,
    inks: inks.slice(0, 8),
    light: inks[8]!,
    glint: inks[9]!,
    skyTop,
    skyLow,
    skyCurve,
    far: skyLow - (night ? 1.5 : 2.4),
    land: night ? 0.2 : 1.1,
    sunny: night ? 2.5 : 3.4,
    shore: night ? 0 : 0.7,
    waterFar: skyLow - (night ? 0.9 : 1.4),
    waterNear: night ? skyTop + 0.1 : skyTop - 1.4,
  }
}

const MOODS: Record<CoveTheme, Record<CoveState, CoveMood>> = {
  dark: {
    working: mood('dark', '060b13 0a1420 0f1f2d 162e3e 1f4254 2d5b6d 4f93a6 a9e6f2 dcf8ff 9fe8f8', {
      sky: [0.8, 4.1, 1.5],
      height: 1,
      glow: 2.2,
      reach: 0.2,
      glitter: 1,
      cloud: 0.8,
      stars: true,
    }),
    waiting: mood('dark', '170c07 2a150b 45220e 683512 95501a c87a28 f0a743 ffd998 fff3d4 ffdc96', {
      sky: [1.5, 3.5, 1.3],
      height: 0.7,
      glow: 3.5,
      reach: 0.31,
      glitter: 1.1,
      cloud: -0.8,
    }),
    finished: mood(
      'dark',
      '0c1015 141920 1e252d 2b333d 3b4550 505b66 7e8a96 cfd8e0 eef3f7 b9c5cf',
      { sky: [1.8, 4.8, 1.4], height: 0.85, glow: 1.1, reach: 0.2, glitter: 0.7, cloud: 0.6 },
    ),
    failed: mood('dark', '0a0506 160a0c 251113 391719 551e1e 7a2a27 a93b31 e2664f f2604c cf4a3c', {
      sky: [0.4, 4.6, 2.6],
      height: 0.2,
      glow: 1.4,
      reach: 0.2,
      glitter: 0.8,
      cloud: -0.9,
    }),
    idle: mood('dark', '06090d 0b1016 111820 18212b 212b37 2b3744 3b4856 66747f 6a7885 4a5866', {
      sky: [0.8, 4.4, 1.7],
      height: 0,
      glow: 0,
      reach: 1,
      glitter: 0,
      cloud: 0.5,
      stars: true,
    }),
  },
  light: {
    working: mood(
      'light',
      '315865 4b7582 6f98a4 95b7c0 b7d0d7 d1e2e7 e6f1f4 f8fcfd 2cb3d6 5cc6e0',
      { sky: [5.4, 7, 1.2], height: 1, glow: 0, reach: 1, glitter: 0.9, cloud: 1 },
    ),
    waiting: mood(
      'light',
      '7d4a1e a96a2a cf9145 e8b871 f3d3a0 f9e4c4 fdf0dd fffaf2 f58a07 f6a63a',
      { sky: [5.7, 7, 1.2], height: 0.7, glow: -2.2, reach: 0.2, glitter: 1.1, cloud: 1 },
    ),
    finished: mood(
      'light',
      '59626c 757f89 949da6 b1b9c0 cad0d5 dde1e5 eceff1 fafbfc ffffff ffffff',
      { sky: [4.9, 6.6, 1.2], height: 0.85, glow: 0, reach: 1, glitter: 0.8, cloud: 0.8 },
    ),
    failed: mood('light', '6b4643 8b625e aa8580 c5a8a4 d9c5c2 e8dad7 f3eae8 fbf7f6 dd3f34 e27169', {
      sky: [4.7, 7, 1.6],
      height: 0.2,
      glow: -0.8,
      reach: 0.2,
      glitter: 0.8,
      cloud: -0.8,
    }),
    idle: mood('light', '6f7a86 8b95a0 a7b0b9 c0c7ce d3d8dd e2e6ea eef1f3 f8f9fa ffffff ffffff', {
      sky: [5.4, 6.6, 1.4],
      height: 0,
      glow: 0,
      reach: 1,
      glitter: 0,
      cloud: 0.6,
    }),
  },
}

export function coveMood(state: CoveState, theme: CoveTheme): CoveMood {
  return MOODS[theme][state]
}
