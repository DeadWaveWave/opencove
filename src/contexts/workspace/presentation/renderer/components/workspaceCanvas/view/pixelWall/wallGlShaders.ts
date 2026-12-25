import { WALL_DOT, WALL_PATTERN, WALL_REST_STEP } from './wallLattice'
import { WALL_TONE } from './wallTone'

const float = (value: number) => value.toFixed(4)
/** Half a step of noise either way, so slow dark gradients show no bands. */
const GRAIN = '(fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0'

/** The full-screen pass: one triangle covering the viewport. */
export const WALL_VERTEX = `#version 300 es
in vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }`

// The water: a faint wash of the light, and over it the lattice's dots (wallLattice.ts). Each
// fragment looks at the few points whose dot can cover it. `paintWallDots` (wallDots.ts) draws
// the same picture on the CPU; keep the two alike.
export const WALL_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uCells;
uniform vec2 uGrid;
uniform float uHeight;
uniform float uDpr;
uniform vec2 uOrigin;
uniform float uCell;
uniform vec3 uGround;
uniform vec3 uDot;
uniform vec2 uLattice;
uniform float uPitch;
uniform float uDensity;
uniform float uHalfway;
out vec4 color;
const float SIZE = ${float(WALL_DOT)};
vec4 lightAt(vec2 css) {
  vec2 g = (css - uOrigin) / uCell - 0.5;
  vec2 i = floor(g);
  vec2 f = g - i;
  f = f * f * (3.0 - 2.0 * f);
  return texture(uCells, (i + f + 0.5) / uGrid);
}
float threshold(ivec2 p) {
  float t = 0.0;
  float weight = 0.25;
  for (int level = 1; level < ${WALL_PATTERN}; level <<= 1) {
    int x = (p.x & level) != 0 ? 1 : 0;
    int y = (p.y & level) != 0 ? 1 : 0;
    t += weight * float(((x ^ y) << 1) | y);
    weight *= 0.25;
  }
  return t;
}
void main() {
  vec2 css = vec2(gl_FragCoord.x, uHeight * uDpr - gl_FragCoord.y) / uDpr;
  vec3 water = mix(uGround, lightAt(css).rgb, ${float(WALL_TONE.glow)});
  vec2 first = ceil((css - uLattice - SIZE * 0.5 - 0.5 / uDpr) / uPitch);
  for (int j = 0; j < 2; j++) {
    for (int i = 0; i < 2; i++) {
      vec2 point = first + vec2(i, j);
      vec2 at = uLattice + point * uPitch;
      vec2 inside = css - floor((at - SIZE * 0.5) * uDpr + 0.5) / uDpr;
      if (min(inside.x, inside.y) < 0.0 || max(inside.x, inside.y) >= SIZE) {
        continue;
      }
      ivec2 p = ivec2(point);
      vec4 cell = lightAt(at);
      float light = cell.a;
      float t = threshold(p);
      float level = ${float(WALL_TONE.coverage)} * pow(light, ${float(WALL_TONE.gamma)}) * uDensity;
      float soft = ${float(WALL_TONE.soft)} * t + 0.0003 * uDensity;
      float lit = smoothstep(t - soft, t + soft, level);
      float rest = (p.x & ${WALL_REST_STEP - 1}) == 0 && (p.y & ${WALL_REST_STEP - 1}) == 0
        ? 1.0
        : (p.x & ${WALL_REST_STEP / 2 - 1}) == 0 && (p.y & ${WALL_REST_STEP / 2 - 1}) == 0 ? uHalfway : 0.0;
      float on = max(lit, rest);
      if (on <= 0.0) {
        continue;
      }
      vec3 hue = light > 0.004 ? (cell.rgb - uGround * (1.0 - light)) / light : uDot;
      vec3 bright = mix(uGround, hue, mix(${float(WALL_TONE.dim)}, 1.0, smoothstep(0.05, 0.7, light)));
      water = mix(water, mix(uDot, bright, smoothstep(0.0, 0.25, light)), on);
    }
  }
  color = vec4(water + ${GRAIN}, 1.0);
}`

// One instance per window: a unit quad scaled to the window's screen rect.
export const FROST_VERTEX = `#version 300 es
in vec4 rect;
uniform vec2 uSize;
out vec2 vCss;
flat out vec4 vRect;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1));
  vec2 css = rect.xy + corner * rect.zw;
  vCss = css;
  vRect = rect;
  gl_Position = vec4(css.x / uSize.x * 2.0 - 1.0, 1.0 - css.y / uSize.y * 2.0, 0.0, 1.0);
}`

// Frosted glass: no dots inside, only a calm wash of the light behind it, from four filtered
// taps between texel centres. Premultiplied, so the frame's corners blend.
export const FROST_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uCells;
uniform vec2 uGrid;
uniform float uDpr;
uniform vec2 uOrigin;
uniform float uCell;
uniform vec3 uGround;
uniform float uRadius;
in vec2 vCss;
flat in vec4 vRect;
out vec4 color;
void main() {
  vec2 half_size = vRect.zw * 0.5;
  vec2 q = abs(vCss - vRect.xy - half_size) - half_size + uRadius;
  float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uRadius;
  float aa = 0.6 / uDpr;
  float inside = 1.0 - smoothstep(-aa, aa, sd);
  vec2 t = (vCss - uOrigin) / uCell / uGrid;
  vec2 off = 0.75 / uGrid;
  vec3 light = 0.25 * (
    texture(uCells, t - off).rgb + texture(uCells, t + off).rgb +
    texture(uCells, t + vec2(off.x, -off.y)).rgb + texture(uCells, t + vec2(-off.x, off.y)).rgb
  );
  color = vec4((mix(uGround, light, ${float(WALL_TONE.frost)}) + ${GRAIN}) * inside, inside);
}`
