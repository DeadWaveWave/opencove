export const COVE_SCENE_VERTEX = `#version 300 es
in vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}`

/**
 * Looking out of a sea cave: an arch of rock, light on the horizon and its path on the water, all
 * of it ordered dither on one lattice of points. `renderCoveStill` paints the same picture without
 * a GPU: change both together.
 *
 * A dark theme lights the points of a dark window; a light theme inks the points of a sheet of
 * paper, so there the rock is dense and the sun is bare.
 *
 * This pass runs once per lattice cell and writes its two colours, the point and the seam around
 * it; `COVE_LATTICE_FRAGMENT` then draws them at full size. Working out the waves for every device
 * pixel instead would cost dozens of times as much for the same picture.
 */
export const COVE_SCENE_FRAGMENT = `#version 300 es
precision highp float;
layout(location = 0) out vec4 seamColor;
layout(location = 1) out vec4 pointColor;
uniform vec2 uSize;
uniform float uCell;
uniform float uTime;
uniform float uDawn;
uniform float uPaper;
uniform vec3 uGround;
uniform vec3 uDeep;
uniform vec3 uLight;
uniform vec3 uPale;

const float HORIZON = 0.655;

float bayer(ivec2 cell) {
  float threshold = 0.0;
  float weight = 0.25;
  for (int i = 0; i < 4; i++) {
    int x = cell.x & 1;
    int y = cell.y & 1;
    threshold += weight * float(x == y ? x : (x == 1 ? 2 : 3));
    weight *= 0.25;
    cell >>= 1;
  }
  return threshold;
}

float hash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1, 0)), f.x),
    mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x),
    f.y);
}

float fbm(vec2 p) {
  return 0.5 * noise(p) + 0.27 * noise(p * 2.03 + 7.0) + 0.15 * noise(p * 4.1 + 3.0) +
    0.08 * noise(p * 8.3);
}

void main() {
  vec2 cell = floor(gl_FragCoord.xy);
  // x is centred, y runs 0 to 1 downwards; both in window heights.
  vec2 u = ((cell + 0.5) * uCell - vec2(uSize.x * 0.5, 0.0)) / uSize.y;
  float light;
  float ink;
  float sun;
  vec3 tint;

  if (u.y < HORIZON) {
    float d = length((u - vec2(0.0, HORIZON)) * vec2(0.62, 1.0));
    float glow = 0.92 * exp(-d * mix(12.0, 7.5, uDawn)) + 0.26 * exp(-d * 2.6);
    float haze = fbm(u * vec2(3.0, 11.0) + vec2(uTime * 0.01, 0.0)) - 0.45;
    light = glow * uDawn + 0.10 * haze * smoothstep(0.0, 0.5, u.y);
    tint = mix(uDeep, uLight, smoothstep(0.05, 0.45, light));
    tint = mix(tint, uPale, smoothstep(0.55, 0.95, light));
    sun = glow;
    ink = 0.13 * (1.0 - smoothstep(0.0, 0.40, glow)) + 0.10 * haze;
  } else {
    // Rows of waves in perspective: the nearer the water, the larger they are.
    float y = u.y - HORIZON;
    float z = 1.0 / (y + 0.006);
    float swell = fbm(vec2(u.x * z * 0.55, z * 1.5 + uTime * 0.35));
    float ripple = noise(vec2(u.x * z * 1.7, z * 4.2 - uTime * 0.5));
    float path = exp(-pow(u.x / (0.05 + y * 0.75), 2.0));
    float distant = exp(-y * 5.0);
    float shore = distant * exp(-abs(u.x) * 2.2);
    float glints = path * (0.15 + 1.25 * smoothstep(0.40, 0.72, 0.6 * swell + 0.4 * ripple));
    light = glints * mix(0.62, 1.0, distant) +
      0.16 * smoothstep(0.45, 0.75, swell) * mix(0.5, 1.0, distant) +
      0.20 * shore;
    light *= uDawn;
    tint = mix(uDeep, uLight, smoothstep(0.08, 0.55, light));
    tint = mix(tint, uPale, smoothstep(0.6, 1.0, light));
    sun = glints + 0.30 * shore;
    ink = (0.10 + 0.40 * smoothstep(0.40, 0.72, swell)) * (1.0 - min(1.0, 1.4 * glints)) *
      (0.35 + 0.65 * smoothstep(0.0, 0.5, abs(u.x) + y * 0.4));
  }

  // The rock is wider than tall in every window shape, so its feet stay in sight.
  vec2 q = vec2(u.x * 1.6 * uSize.y / uSize.x, u.y) - vec2(0.03, 0.80);
  float angle = atan(q.x, -q.y);
  float radius = length(q * vec2(0.86, 1.0));
  float edge = 0.690 + 0.050 * sin(angle * 2.0 + 0.6) +
    0.085 * (fbm(vec2(angle * 2.6 + 5.0, 2.0)) - 0.5) +
    0.020 * (noise(vec2(angle * 19.0, 4.0)) - 0.5);
  float depth = radius - edge;
  if (depth > 0.0) {
    float strata = fbm(vec2(angle * 5.0, radius * 13.0));
    float foot = smoothstep(0.0, 0.16, u.y - 0.80);
    light = (0.50 * exp(-depth * 26.0) + 0.13 * exp(-depth * 5.0)) * (0.35 + 1.2 * strata) *
      (1.0 - 0.75 * foot) * mix(0.3, 1.0, uDawn);
    tint = mix(uDeep, uLight, exp(-depth * 30.0) * 0.8) * 0.85;
    sun = 0.0;
    ink = (0.62 * exp(-depth * 18.0) + 0.26 * exp(-depth * 3.0)) * (0.45 + 1.1 * strata);
  }

  // No points behind the words, and they come back softly around them.
  vec2 calm = (vec2(u.x, u.y - 0.375) * uSize.y / uCell) /
    vec2(min(110.0, uSize.x / uCell * 0.32), 50.0);
  float hush = 1.0 - min(1.0, 1.25 * exp(-dot(calm, calm) * 1.1));
  float threshold = bayer(ivec2(cell)) + 0.004;

  if (uPaper > 0.5) {
    ink *= hush * mix(0.6, 1.0, uDawn);
    vec3 pigment = mix(uLight, uDeep, smoothstep(0.08, 0.5, ink));
    vec3 paper = mix(uGround, uPale, min(1.0, sun * uDawn));
    float on = smoothstep(0.0, 0.05, ink - threshold);
    seamColor = vec4(paper, 1.0);
    pointColor = vec4(mix(paper, pigment, on), 1.0);
    return;
  }
  light *= hush;
  float on = smoothstep(0.0, 0.05, light - threshold);
  vec3 water = uGround + tint * light * light * 0.10;
  seamColor = vec4(water, 1.0);
  pointColor = vec4(mix(water, tint * mix(0.55, 1.0, light), on), 1.0);
}`

export const COVE_LATTICE_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
out vec4 color;
uniform sampler2D uSeam;
uniform sampler2D uPoint;
uniform int uHeight;
uniform int uCell;
uniform int uPointSize;

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  pixel.y = uHeight - 1 - pixel.y;
  ivec2 cell = pixel / uCell;
  ivec2 within = pixel - cell * uCell;
  bool isPoint = within.x < uPointSize && within.y < uPointSize;
  color = isPoint ? texelFetch(uPoint, cell, 0) : texelFetch(uSeam, cell, 0);
}`
