import * as THREE from 'three';

// Fikir yıldızları + galaksi tozu (aynı malzeme dili) ve takımyıldız çizgileri.

const STAR_VS = /* glsl */`
attribute float aSize;
attribute float aBright;
attribute float aPhase;
attribute float aGroup;
attribute float aPage;
attribute float aSpike;
uniform float uTime, uTwinkle, uFocus, uDim, uHlPage, uHl, uPR, uFade, uClearR, uShadowR;
varying float vA;
// Kara delik maskesi: önündekiler kara delik çevresinden soluklaşır (kare 03/08'deki açık alan),
// arkasında kalıp gölge/halka izdüşümüne düşenler tamamen gizlenir (gölge diski temiz kalır).
float bhClear(vec3 p) {
  vec3 c = cameraPosition;
  float cl = length(c);
  vec3 d = -c / cl;
  float t = dot(p - c, d);
  if (t <= 1.0) return 1.0;
  float perp = length((p - c) - d * t) * cl / t;   // kara delik derinliğine izdüşüm
  if (t >= cl) return smoothstep(uShadowR * 1.05, uShadowR * 1.45, perp);
  return mix(0.12, 1.0, smoothstep(uClearR * 0.55, uClearR * 1.25, perp));
}

varying float vSpike;
varying float vSharp;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float att = clamp(330.0 / max(1.0, -mv.z), 0.8, 1.7);
  float tw = 1.0 + uTwinkle * 0.28 * sin(uTime * (0.6 + fract(aPhase * 7.13) * 1.6) + aPhase * 37.0);
  float inF = (uFocus < -0.5 || abs(aGroup - uFocus) < 0.5) ? 1.0 : 0.0;
  float g = mix(1.0, mix(0.035, 1.0, inF), uDim);
  float hl = (aPage > -0.5 && abs(aPage - uHlPage) < 0.5) ? uHl : 0.0;
  vA = aBright * tw * g * (1.0 + hl * 0.9) * uFade * max(bhClear(position), hl);
  vSpike = aSpike;
  vSharp = aSize;
  gl_PointSize = aSize * att * uPR * (1.0 + hl * 0.35);
}`;

const STAR_FS = /* glsl */`
varying float vA;
varying float vSpike;
varying float vSharp;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(p, p);
  if (d2 > 1.0) discard;
  // çekirdek boyutu piksel cinsinden sabit kalsın: büyük nokta (parıltılı) için daha keskin
  float k = vSpike > 0.5 ? 70.0 : 16.0;
  float core = exp(-d2 * k) * 1.25;
  float halo = exp(-d2 * (vSpike > 0.5 ? 14.0 : 4.5)) * 0.3;
  float sp = 0.0;
  if (vSpike > 0.5) {
    float ax = abs(p.x), ay = abs(p.y);
    sp = exp(-ay * 55.0) * exp(-ax * 3.2) + exp(-ax * 55.0) * exp(-ay * 3.2);
    sp *= 0.55;
  }
  float a = (core + halo + sp) * (1.0 - d2) * vA;
  gl_FragColor = vec4(vec3(1.0, 0.965, 0.92) * a, a);
}`;

const LINE_VS = /* glsl */`
attribute float aAlpha;
attribute float aGroupA;
attribute float aGroupB;
attribute float aPageA;
attribute float aPageB;
uniform float uFocus, uDim, uHlPage, uHl, uFade;
varying float vA;
varying float vHl;
varying vec3 vW;

void main() {
  vW = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  float fa = (uFocus < -0.5 || abs(aGroupA - uFocus) < 0.5) ? 1.0 : 0.0;
  float fb = (uFocus < -0.5 || abs(aGroupB - uFocus) < 0.5) ? 1.0 : 0.0;
  float inF = max(fa, fb) * (fa * fb > 0.5 ? 1.0 : 0.45);
  float g = mix(1.0, mix(0.02, 1.0, inF), uDim);
  float hl = (abs(aPageA - uHlPage) < 0.5 || abs(aPageB - uHlPage) < 0.5) ? uHl : 0.0;
  vA = aAlpha * g * (1.0 + hl * 2.2) * uFade;
  vHl = hl;
}`;

const LINE_FS = /* glsl */`
uniform float uClearR, uShadowR;
varying float vA;
varying float vHl;
varying vec3 vW;
// Kara delik maskesi: önündekiler kara delik çevresinden soluklaşır (kare 03/08'deki açık alan),
// arkasında kalıp gölge/halka izdüşümüne düşenler tamamen gizlenir (gölge diski temiz kalır).
float bhClear(vec3 p) {
  vec3 c = cameraPosition;
  float cl = length(c);
  vec3 d = -c / cl;
  float t = dot(p - c, d);
  if (t <= 1.0) return 1.0;
  float perp = length((p - c) - d * t) * cl / t;   // kara delik derinliğine izdüşüm
  if (t >= cl) return smoothstep(uShadowR * 1.05, uShadowR * 1.45, perp);
  return mix(0.12, 1.0, smoothstep(uClearR * 0.55, uClearR * 1.25, perp));
}
void main() {
  // parça başına maske: gölgeyi kesen çizgi parçaları da gizlenir
  float a = vA * smoothstep(22.0, 48.0, length(vW)) * max(bhClear(vW), vHl);
  gl_FragColor = vec4(vec3(1.0, 0.97, 0.93) * a, a);
}`;

export function createStarUniforms() {
  return {
    uTime: { value: 0 }, uTwinkle: { value: 1 }, uFocus: { value: -1 }, uDim: { value: 0 },
    uHlPage: { value: -1 }, uHl: { value: 0 }, uPR: { value: 1 }, uFade: { value: 0 }, uClearR: { value: 40 }, uShadowR: { value: 9.6 },
  };
}

function starMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    uniforms, vertexShader: STAR_VS, fragmentShader: STAR_FS,
    transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendEquation: THREE.AddEquation,
  });
}

function makePoints(list, uniforms, withPage) {
  const n = list.length;
  const pos = new Float32Array(n * 3), size = new Float32Array(n), bright = new Float32Array(n);
  const phase = new Float32Array(n), group = new Float32Array(n), page = new Float32Array(n), spike = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = list[i];
    pos[i * 3] = s.x; pos[i * 3 + 1] = s.y; pos[i * 3 + 2] = s.z;
    size[i] = s.size; bright[i] = s.bright;
    phase[i] = ((i * 0.618034) % 1);
    group[i] = s.group; page[i] = withPage ? s.page : -1; spike[i] = s.spike ? 1 : 0;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aBright', new THREE.BufferAttribute(bright, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  geo.setAttribute('aGroup', new THREE.BufferAttribute(group, 1));
  geo.setAttribute('aPage', new THREE.BufferAttribute(page, 1));
  geo.setAttribute('aSpike', new THREE.BufferAttribute(spike, 1));
  const pts = new THREE.Points(geo, starMaterial(uniforms));
  pts.frustumCulled = false;
  return pts;
}

export function createStars(layout, uniforms) {
  const stars = makePoints(layout.stars, uniforms, true);
  stars.renderOrder = 5;
  const dust = makePoints(layout.dust, uniforms, false);
  dust.renderOrder = 3;

  const L = layout.lines, n = L.length;
  const pos = new Float32Array(n * 6), alpha = new Float32Array(n * 2);
  const ga = new Float32Array(n * 2), gb = new Float32Array(n * 2), pa = new Float32Array(n * 2), pb = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const l = L[i];
    for (let k = 0; k < 6; k++) pos[i * 6 + k] = l[k];
    for (let v = 0; v < 2; v++) {
      alpha[i * 2 + v] = l[6]; ga[i * 2 + v] = l[7]; gb[i * 2 + v] = l[8];
      pa[i * 2 + v] = l[9]; pb[i * 2 + v] = l[10];
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
  geo.setAttribute('aGroupA', new THREE.BufferAttribute(ga, 1));
  geo.setAttribute('aGroupB', new THREE.BufferAttribute(gb, 1));
  geo.setAttribute('aPageA', new THREE.BufferAttribute(pa, 1));
  geo.setAttribute('aPageB', new THREE.BufferAttribute(pb, 1));
  const lineMat = new THREE.ShaderMaterial({
    uniforms, vertexShader: LINE_VS, fragmentShader: LINE_FS,
    transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });
  const lines = new THREE.LineSegments(geo, lineMat);
  lines.frustumCulled = false;
  lines.renderOrder = 4;
  return { stars, dust, lines };
}
