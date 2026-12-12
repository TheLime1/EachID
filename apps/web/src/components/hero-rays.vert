#version 300 es
precision highp float;

uniform vec2 resolution;
uniform float time;
uniform vec3 pointer;

out vec2 position;
out float along;
out float local;
flat out float tilt;
flat out float phase;
flat out float bend;
flat out float reach;
flat out float curve;
flat out float falloff;
flat out float distanceFade;
flat out float lightY;
flat out float highlight;
flat out float reveal;

void main() {
  // Twelve parallel quads cover the visible ellipse. Coordinates are in a
  // 960-unit-high design plane, including on narrower, cropped canvases.
  float band = (float(gl_InstanceID) - 5.5) * 92.;
  local = (gl_VertexID & 1) == 0 ? -46. : 46.;
  float u = gl_VertexID < 2 ? -552. : 552.;
  float v = band + local;
  position = vec2(u + v, u - v) * .70710678;
  gl_Position = vec4(position * vec2(resolution.y / resolution.x, -1.) / 480., 0., 1.);

  // Evaluate the motion per stripe, leaving its actual edges stationary.
  float intro = smoothstep(0., 2.2, time);
  reveal = smoothstep(0., .15, intro);
  vec2 drift = vec2(53. * sin(time * .36), 51. * sin(time * .33)) * intro;
  vec2 focus = mix(drift, pointer.xy * .42, pointer.z);
  along = u - (focus.x + focus.y) * .70710678;
  float offset = band - (focus.x - focus.y) * .70710678;
  tilt = clamp(offset / 57., -1., 1.);
  phase = time * .86 + band * .003;
  bend = 52. * sin(phase) + 21. * sin(phase * .53);
  curve = 44. * cos(.48 * time + .006 * band);
  float gap = abs(offset) - 46.;
  reach = 342. + 24. * sin(phase * .64) - 405. * (1. - intro) - .0042 * gap * gap;
  distanceFade = abs(offset) * .21;
  falloff = smoothstep(0., .95, intro + .34 - abs(offset) / 740.);

  float sweep = sin(time * 1.01 + .52 * sin(time * .55) + .56);
  lightY = -238. * cos(time * .24 - 2.1) + sweep * 60.;
  highlight = smoothstep(-.55, 1., sweep) * (1. - pointer.z) * smoothstep(2., 5., time);
}
