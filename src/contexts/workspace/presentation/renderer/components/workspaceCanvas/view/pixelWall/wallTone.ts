/**
 * How light becomes dots, shared by the shader and the Canvas 2D fallback. A cell carries its
 * colour already mixed over the ground, and in its alpha how much of that is light.
 */
export const WALL_TONE = {
  /** Share of the area dots cover at full light, and how slowly faint light starts to show. */
  coverage: 0.44,
  gamma: 1.6,
  /** How gradually a dot comes and goes around its threshold, as a share of that threshold. */
  soft: 0.12,
  /** The water under the dots takes this share of the light's colour. */
  glow: 0.15,
  /**
   * Behind glass there are no dots, only this share of the light. It is also the most a colour
   * behind text can move from the ground, which the theme contrast checks rely on (I6).
   */
  frost: 0.3,
  /** Faint light is drawn with dimmer dots, not only with fewer. */
  dim: 0.5,
} as const
