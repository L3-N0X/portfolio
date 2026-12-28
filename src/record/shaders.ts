/** Shared lighting: a photo studio built from maths, tinted by the backdrop colour. */
const STUDIO = /* glsl */ `
uniform vec3 uSky;
uniform vec3 uCam;
uniform vec2 uFog;
uniform float uKey;

float box(vec3 d, vec3 dir, vec3 right, vec2 size, float soft) {
  float f = dot(d, dir);
  if (f <= 0.0) return 0.0;
  vec3 up = cross(dir, right);
  vec2 p = vec2(dot(d, right), dot(d, up)) / f;
  vec2 q = smoothstep(size + soft, size - soft, abs(p));
  return q.x * q.y;
}

/**
 * How much the surface bends within one pixel, as extra roughness. Without it, reflections
 * smaller than a pixel turn into bright specks and dotted lines.
 */
float bend(vec3 n) {
  vec3 x = dFdx(n), y = dFdy(n);
  return min(0.45, sqrt(0.5 * (dot(x, x) + dot(y, y))));
}

/** The lights as seen in direction d. Blur widens them without making them brighter. */
vec3 studio(vec3 d, float ambient, float blur) {
  float up = d.y;
  vec3 c = uSky * ambient * mix(1.15, 0.22, smoothstep(0.0, 0.7, up));
  c *= smoothstep(-0.25, 0.05, up);
  // big overhead softbox, back left
  vec3 a = normalize(vec3(-0.55, 0.62, -0.62));
  c += vec3(4.2) * uKey * box(d, a, normalize(cross(vec3(0.0, 1.0, 0.0), a)), vec2(0.1, 0.42), 0.16 + blur);
  // narrow strip, right
  vec3 b = normalize(vec3(0.85, 0.42, -0.25));
  c += vec3(1.9) * uKey * box(d, b, normalize(cross(vec3(0.0, 1.0, 0.0), b)), vec2(0.09, 0.8), 0.04 + blur);
  // fill behind the camera
  vec3 f = normalize(vec3(0.15, 0.55, 0.9));
  c += vec3(1.1) * uKey * box(d, f, normalize(cross(vec3(0.0, 1.0, 0.0), f)), vec2(0.06, 0.3), 0.14 + blur);
  return c;
}

vec3 grade(vec3 c) {
  c = c / (1.0 + max(max(c.r, c.g), c.b) * 0.22);
  return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
}
`;

/** Reading rooms: vinyl gets darker towards the bottom of the screen, where the text is. */
const SHADE = /* glsl */ `
uniform vec3 uShade; // screen height in pixels, where it starts, strength
float shade() {
  float y = gl_FragCoord.y / uShade.x;
  return 1.0 - uShade.z * smoothstep(uShade.y, uShade.y * 0.35, y);
}
`;

const POLAR = /* glsl */ `
#define TAU 6.28318530718
uniform sampler2D uHeights; // height, slope across, slope along, height of the neighbours
uniform float uAmp;
uniform vec3 uActive;       // r0, r1 of the track being played, relief of all the others
uniform float uRot;
uniform vec4 uR;            // inner, outer, edge, label
uniform vec4 uNeedle;       // tip x, z and the direction of the cartridge
uniform float uNeedleSize;
uniform float uNeedleY;     // height of the tip
uniform float uNeedleTilt;

float lap(float th) { return (uRot - th) / TAU; }

vec4 cubic(float v) {
  vec4 n = vec4(1.0, 2.0, 3.0, 4.0) - v;
  vec4 s = n * n * n;
  float x = s.x, y = s.y - 4.0 * s.x, z = s.z - 4.0 * s.y + 6.0 * s.x;
  return vec4(x, y, z, 6.0 - x - y - z) / 6.0;
}
/**
 * Presses ridges down where they would run into the cartridge: they may reach up to its
 * underside, and a little higher with every step to the side. Returns the height that is
 * left, and how much of the slope.
 */
vec2 clear(float h, vec2 p) {
  vec2 q = (p - uNeedle.xy) / uNeedleSize;
  float along = dot(q, uNeedle.zw), side = abs(q.x * uNeedle.w - q.y * uNeedle.z), back = max(along, 0.0);
  float room = 0.05 + 0.13 * smoothstep(0.0, 0.34, along) + 0.16 * smoothstep(0.66, 1.0, along) + 0.05 * max(along - 1.0, 0.0);
  room += back * uNeedleTilt + 0.9 * (max(side - 0.13, 0.0) + max(-along, 0.0));
  float top = uNeedleY + room * uNeedleSize, k = 0.05 * uNeedleSize;
  float w = clamp(0.5 + 0.5 * (h - top) / k, 0.0, 1.0);
  return vec2(mix(h, top, w) - k * w * (1.0 - w), 1.0 - w);
}

const vec2 TEX = vec2(${"TEXW"}.0, ${"TEXH"}.0);

/**
 * Bicubic, so ridges stay smooth up close. Slopes are baked in, one lookup is enough.
 * px is the size of a pixel on the record: from afar, ridges blend instead of flickering.
 */
vec4 relief(float th, float r, float px) {
  if (r < uR.x - 2.0 * px || r > uR.y + 2.0 * px) return vec4(0.0);
  vec2 st = vec2(lap(th), (r - uR.x) / (uR.y - uR.x)) * TEX - 0.5;
  vec2 f = fract(st); st -= f;
  vec4 xc = cubic(f.x), yc = cubic(f.y);
  vec4 c = st.xxyy + vec2(-0.5, 1.5).xyxy;
  vec4 s = vec4(xc.xz + xc.yw, yc.xz + yc.yw);
  vec4 o = (c + vec4(xc.yw, yc.yw) / s) / TEX.xxyy;
  float sx = s.x / (s.x + s.y), sy = s.z / (s.z + s.w);
  vec4 h = mix(
    mix(textureLod(uHeights, o.yw, 0.0), textureLod(uHeights, o.xw, 0.0), sx),
    mix(textureLod(uHeights, o.yz, 0.0), textureLod(uHeights, o.xz, 0.0), sx), sy);
  float lod = log2(max(px * TEX.y / (uR.y - uR.x), 1e-4)) + 1.0;
  if (lod > 0.0) h = mix(h, textureLod(uHeights, vec2(lap(th), (r - uR.x) / (uR.y - uR.x)), lod), min(lod, 1.0));
  // Every edge is at least a pixel or two wide, a hard one would flicker.
  float soft = max(px, 1e-4);
  float inside = smoothstep(uActive.x - 0.03 - soft, uActive.x - 0.03 + soft, r) * smoothstep(uActive.y + 0.03 + soft, uActive.y + 0.03 - soft, r);
  float disc = smoothstep(uR.x - 2.0 * soft, uR.x + 2.0 * soft, r) * smoothstep(uR.y + 2.0 * soft, uR.y - 2.0 * soft, r);
  h *= uAmp * disc * mix(uActive.z, 1.0, inside);
  vec2 c2 = clear(h.x, vec2(cos(th), sin(th)) * r);
  return vec4(c2.x, h.yz * c2.y, h.w);
}
`;

export const discVert = (w: number, h: number) =>
  (POLAR.replace("TEXW", `${w}`).replace("TEXH", `${h}`) + /* glsl */ `
uniform vec2 uFocus;  // radius, detail width
uniform float uRows;  // rings of vertices
out vec3 vPos;
out vec2 vPolar;

float asinh_(float x) { return log(x + sqrt(x * x + 1.0)); }

void main() {
  // Vertices bunch up around the camera and thin out exponentially.
  float k = uFocus.y;
  // The disc runs on under the label, so nothing shows through between them.
  float a0 = asinh_((uR.w - 0.12 - uFocus.x) / k), a1 = asinh_((uR.z - uFocus.x) / k);
  float r = uFocus.x + k * sinh(mix(a0, a1, uv.y));
  float ka = k * 1.6 / uFocus.x;
  float th = -ka * 1.2 + ka * sinh((uv.x * 2.0 - 1.0) * asinh_(3.14159265 / ka));
  // Far away the vertices are too few for the fine ridges, so they get the smoothed ones.
  float gap = k * cosh(mix(a0, a1, uv.y)) * (a1 - a0) / uRows;
  float h = relief(th, r, gap * 0.5).x;
  float lip = smoothstep(uR.z - 0.1, uR.z, r);
  h += 0.03 * smoothstep(uR.z - 0.22, uR.z - 0.12, r) - 0.09 * lip * lip;
  vec3 p = vec3(cos(th) * r, h, sin(th) * r);
  vPolar = vec2(th, r);
  vec4 w = modelMatrix * vec4(p, 1.0);
  vPos = p;
  gl_Position = projectionMatrix * viewMatrix * w;
}`);

export const discFrag = (w: number, h: number) =>
  (POLAR.replace("TEXW", `${w}`).replace("TEXH", `${h}`) + STUDIO + SHADE + /* glsl */ `
uniform sampler2D uEtch;
uniform float uNeedleLift;
uniform float uFine;     // rendered pixels per pixel on screen
uniform vec3 uCamL;
uniform mat3 uM;
uniform vec3 uBand;      // r0, r1, amount of the highlighted track
uniform vec3 uBandColor;
uniform float uGlow;
uniform float uAmbient;
in vec3 vPos;
in vec2 vPolar;
out vec4 frag;

float ringLines(float r, float fw) {
  // Grooves stay about the same size on screen at any zoom.
  float want = max(fw * 6.0, 0.0007);
  float l = log2(want);
  float p0 = exp2(floor(l)), t = fract(l);
  float a = sin(r / p0 * TAU), b = sin(r / (p0 * 2.0) * TAU);
  return mix(a, b, t);
}

void main() {
  float r = vPolar.y, th = atan(vPos.z, vPos.x);
  vec3 radial = vec3(cos(th), 0.0, sin(th));
  vec3 tang = vec3(-radial.z, 0.0, radial.x);
  float dist = length(uCamL - vPos);
  float fw = max(length(vec2(dFdx(r), dFdy(r))), 1e-5);

  vec4 rel = relief(th, r, fw);
  float h = rel.x, dr = rel.y, dt = rel.z;

  float grooved = smoothstep(uR.x - 0.02, uR.x + 0.02, r) * smoothstep(uR.y + 0.02, uR.y - 0.02, r);
  float lip = smoothstep(uR.z - 0.2, uR.z, r);
  dr -= lip * 1.6 * smoothstep(uR.z - 0.08, uR.z, r);

  vec3 N = normalize(vec3(0.0, 1.0, 0.0) - radial * dr - tang * dt);
  vec3 V = normalize(uCamL - vPos);
  vec3 across = normalize(radial - N * dot(radial, N));

  float g = ringLines(r, fw * uFine);
  // Loud passages have rougher grooves, exactly like on a real record.
  float loud = smoothstep(0.0, 0.11, h);
  float rough = mix(0.06, mix(0.34, 0.62, loud), grooved);
  float micro = g * mix(0.02, 0.13, grooved);

  // Dead wax: run-out spiral and etched text.
  float etch = 0.0;
  if (r > uR.w && r < uR.x) {
    float v = (r - uR.w) / (uR.x - uR.w);
    etch = texture(uEtch, vec2(fract(lap(th)), 1.0 - v)).r;
    float sp = abs(fract((r - uR.w) * 5.0 - lap(th)) - 0.5);
    micro += 0.3 * smoothstep(0.03 + fw * 10.0, 0.0, sp);
    rough = mix(rough, 0.9, etch);
  }

  float b = bend(N);
  rough = sqrt(rough * rough + b * b);

  // The groove walls smear every reflection across the groove. The blur closes the gaps between the samples.
  vec3 spec = vec3(0.0);
  float wsum = 0.0;
  for (int i = -5; i <= 5; i++) {
    float s = float(i) / 5.0;
    vec3 n = normalize(N + across * (s * rough + micro));
    float w = exp(-s * s * 2.2);
    float nv = clamp(dot(n, V), 0.0, 1.0);
    float F = 0.05 + 0.42 * pow(1.0 - nv, 4.0);
    spec += studio(uM * reflect(-V, n), uAmbient, rough * 0.3 + b) * F * w;
    wsum += w;
  }
  spec /= wsum;

  // Valleys sit in the shade of their neighbours.
  float ao = 1.0 / (1.0 + max(0.0, rel.w - h) * 22.0);

  // Shadow of the cartridge, so the needle really touches the record.
  vec2 q = vPos.xz - uNeedle.xy;
  float along = clamp(dot(q, uNeedle.zw), 0.05 * uNeedleSize, 2.2 * uNeedleSize);
  float off = length(q - uNeedle.zw * along) / uNeedleSize;
  float occlude = 1.0 - 0.72 * smoothstep(0.42, 0.02, off) / (1.0 + uNeedleLift * 9.0);

  vec3 col = vec3(0.0055) + uSky * 0.006;
  col += spec * mix(1.0, ao, 0.85);
  // Light leaks through thin crests, as it does through pressed vinyl.
  float crest = smoothstep(0.02, 0.2, h);
  col += uSky * crest * uGlow * (0.3 + 0.7 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.0));
  col *= occlude;
  col += etch * vec3(0.16) * (0.4 + dot(spec, vec3(1.0)));

  // Vinyl is black first: a film-like toe keeps the haze out of the shadows.
  col *= col / (col + 0.045);

  float inBand = smoothstep(uBand.x - fw, uBand.x, r) * smoothstep(uBand.y + fw, uBand.y, r) * uBand.z;
  col = mix(col, uBandColor * (0.32 + dot(spec, vec3(0.9)) + h * 3.2), inBand);

  // Distance takes on a little of the backdrop, but the vinyl always stays solid.
  col = mix(col, uSky * 0.2, 0.6 * smoothstep(uFog.x, uFog.y, dist));
  frag = vec4(grade(col * shade()), 1.0);
}`);

export const labelVert = /* glsl */ `
out vec2 vUv2;
out vec3 vPos;
out vec3 vN;
void main() {
  vUv2 = uv;
  vN = normalize(mat3(modelMatrix) * normal);
  vPos = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export const labelFrag = STUDIO + SHADE + /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uPaper;
in vec2 vUv2;
in vec3 vPos;
in vec3 vN;
out vec4 frag;
void main() {
  float ink = texture(uMap, vUv2).r;
  vec3 V = normalize(uCam - vPos);
  float r = length(vUv2 - 0.5) * 2.0;
  float press = smoothstep(0.012, 0.0, abs(r - 0.36)) * 0.25; // moulded ring
  vec3 N = normalize(vN);
  float sheen = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0) * 0.25;
  vec3 col = mix(uPaper, vec3(0.012), ink) * (0.94 - press);
  col += studio(reflect(-V, N), 0.6, 0.0) * (0.008 + sheen * 0.12);
  frag = vec4(grade(col * shade()), 1.0);
}`;

/** Tonearm and spindle: painted plastic, brushed metal, diamond. */
export const propVert = /* glsl */ `
centroid out vec3 vN;
centroid out vec3 vPos;
void main() {
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vPos = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export const propFrag = STUDIO + /* glsl */ `
uniform vec3 uBase;
uniform float uMetal;
uniform float uRough;
centroid in vec3 vN;
centroid in vec3 vPos;
out vec4 frag;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam - vPos);
  if (dot(N, V) < 0.0) N = -N;
  float b0 = bend(vN), rough = sqrt(uRough * uRough + b0 * b0);
  vec3 t = normalize(cross(N, vec3(0.31, 0.9, 0.29)));
  vec3 b = cross(N, t);
  vec3 s = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    float a = float(i) * 1.5708 + 0.6;
    s += studio(reflect(-V, normalize(N + (t * cos(a) + b * sin(a)) * rough)), 1.0, rough * 0.5 + b0);
  }
  s *= 0.25;
  s = mix(s, vec3(dot(s, vec3(0.3333))), 0.6); // keep white white on a coloured set
  float F = 0.045 + (0.955 - min(0.8, b0 * 2.0)) * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);
  float wrap = 0.3 + 0.7 * clamp(dot(N, normalize(vec3(-0.4, 0.8, 0.1))) * 0.6 + 0.4, 0.0, 1.0);
  vec3 col = mix(uBase * wrap + s * F, uBase * s * 0.95 + uBase * 0.04, uMetal);
  frag = vec4(grade(col), 1.0);
}`;

/** Shrinks the oversized picture to the screen with a soft filter, a bit wider than one pixel. */
export const shrinkVert = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export const shrinkFrag = /* glsl */ `
uniform sampler2D uPicture;
uniform vec2 uScreen;
out vec4 frag;
void main() {
  vec4 sum = vec4(0.0);
  float all = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 o = vec2(x, y) * 0.4;
    float w = exp(-dot(o, o) * 2.6);
    sum += textureLod(uPicture, (gl_FragCoord.xy + o) / uScreen, 0.0) * w;
    all += w;
  }
  frag = sum / all;
}`;
