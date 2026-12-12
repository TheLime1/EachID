#version 300 es
precision highp float;
precision highp int;
uniform sampler2D ridges;
uniform float time;
uniform vec2 resolution;
uniform vec3 pointer;
uniform vec4 title;
out vec4 color;
const vec3 bg=vec3(7.,8.,9.)/255.;
const vec3 ink=vec3(192.,255.,24.)/255.;
float grain(vec2 pixel){
  uvec2 coord = uvec2(pixel);
  uint n = coord.x + 4099u * coord.y;
  n = (n ^ (n >> 16)) * 0x7feb352du;
  n = (n ^ (n >> 15)) * 0x846ca68bu;
  return float(n ^ (n >> 16)) / 4294967296. - .5;
}
float bell(float x){return exp(-x*x);}
void main(){
  vec2 uv=vec2(gl_FragCoord.x/resolution.x,1.-gl_FragCoord.y/resolution.y);
  vec2 p=(uv-.5)*2.;
  // Use the logo strictly as a flat coverage mask, with subpixel antialiasing.
  float d=(texture(ridges,uv).r*255.-128.)*.5;
  float aa=max(.65,.76*1536./resolution.x);
  float surface=smoothstep(-aa,aa,d);
  float vignette=1.-smoothstep(.69,1.,length(p*vec2(.97,1.02)));
  vignette*=smoothstep(-.96,-.56,p.y);
  if(d < -aa || vignette<=0.){color=vec4(bg,1.);return;}
  // Pointer position steers the angle and travel of an extended sheet of light.
  // No point source, ridge normals, specular highlights or edge lighting.
  float activeMix=pointer.z;
  float t=time;
  float slope=mix(.62+.33*sin(.53*t+.6),.58+.67*pointer.x,activeMix);
  float offset=mix(.64*sin(.79*t-1.17),.84*pointer.y+.34*pointer.x,activeMix);
  float along=(p.y+slope*p.x)*inversesqrt(1.+slope*slope);
  float band=along-offset+.085*sin(4.*p.x+t*.86);
  float intensity=bell(band/.47);
  float echo=bell((along+.63*sin(.49*t+.1)-.10)/.35);
  float n=grain(gl_FragCoord.xy);
  float level=intensity+.29*echo;
  float fill=smoothstep(.18,.87,level+n*.24);
  float tone=.072+.10*echo+.83*fill+n*.04*fill;
  vec2 q=(p-title.xy)/title.zw;
  float shade=.245+.755*smoothstep(.61,1.10,length(q));
  float reveal=.25+.75*smoothstep(-.32,.94,t*.98+.22-p.y*.42);
  color=vec4(bg+ink*surface*tone*shade*vignette*reveal,1.);
}
