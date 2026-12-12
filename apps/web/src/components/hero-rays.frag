#version 300 es
precision highp float;
precision highp int;

uniform vec2 resolution;
uniform vec3 pointer;

in vec2 position;
in float along;
in float local;
flat in float tilt;
flat in float phase;
flat in float bend;
flat in float reach;
flat in float curve;
flat in float falloff;
flat in float distanceFade;
flat in float lightY;
flat in float highlight;
flat in float reveal;
out vec4 color;

const vec3 canvas = vec3(7., 8., 9.) / 255.;
const vec3 lime = vec3(192., 255., 24.) / 255.;

float grain(vec2 pixel) {
  uvec2 coord = uvec2(pixel);
  uint n = coord.x + 4099u * coord.y;
  n = (n ^ (n >> 16)) * 0x7feb352du;
  n = (n ^ (n >> 15)) * 0x846ca68bu;
  return float(n ^ (n >> 16)) / 4294967296. - .5;
}

float bell(float x) {
  return exp(-x * x);
}

void main() {
  vec2 ellipse = position / vec2(600., 480.);
  float radius2 = dot(ellipse, ellipse);
  if (radius2 >= 1.) {
    color = vec4(canvas, 1.);
    return;
  }

  // Distance to the physical boundary is independent of the light. Feather
  // both sides in framebuffer pixels, even at fractional device scales.
  float pixel = 960. / resolution.y;
  float seam = 46. - abs(local);
  float halfGap = max(.94 * pixel, .95);
  float surface = smoothstep(halfGap - .82 * pixel, halfGap + .82 * pixel, seam);
  float textureWeight = smoothstep(halfGap, halfGap + 9., seam);
  float noise = grain(gl_FragCoord.xy) * textureWeight;

  float edge = 46. - local * tilt;
  float lengthwise = along + bend * (edge / 46. - 1.);
  float inside = reach + 55. * exp(-edge * .067) - edge * 1.18 - abs(lengthwise);
  inside += curve * sin(.034 * edge) * clamp(lengthwise / 190., -1., 1.);
  float body = smoothstep(-32., 32., inside + noise * 72.);

  // Reflections can brighten a fixed lip but never cross the separator.
  float lip = seam - halfGap - 1.1 * pixel;
  float line = bell(lip / (1.3 * pixel + max(0., inside) * .023));
  float fade = falloff * (1. - smoothstep(200., 470., abs(along) + distanceFade));
  float reflection = fade * (1. - smoothstep(0., 46., edge));
  float rim = bell((lip - 2.) / 5.) * (1. - body) * reflection;
  float coverage = max(body, line * reflection);

  float shine = bell((position.y - lightY + .68 * (edge - 46.)) / 177.) * highlight;
  vec2 delta = (position - pointer.xy) / 172.;
  float spot = exp(-dot(delta, delta)) * pointer.z;
  float brightness = .85 + .16 * cos(phase + along * .004) + noise * .055;
  vec3 ink = mix(lime * brightness, vec3(.93, 1., .77), shine * .94);
  ink = mix(ink, vec3(.95, 1., .81), spot);
  vec3 rays = ink * coverage + vec3(.14, .7, .58) * rim * (.30 + shine);
  rays += spot * (.09 + line * .28) * lime;

  float shade = smoothstep(118., 285., length(position * vec2(.65, 1.)));
  float vignette = 1. - smoothstep(.52, 1., radius2);
  color = vec4(canvas + rays * mix(.37, 1., shade) * vignette * reveal * surface, 1.);
}
