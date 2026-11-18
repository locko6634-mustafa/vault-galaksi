import * as THREE from 'three';

// Kara delik: kameraya dönük dörtgen üzerinde yaklaşık Schwarzschild ışın bükme.
// Yerel birim: rs = 1. Toplanma diski yerel XZ düzleminde (y = 0).

export const RS = 5.9;          // dünya birimi cinsinden Schwarzschild yarıçapı
const RB = 9.5;                // sınır küresi (rs)

const VS = /* glsl */`
uniform vec3 uCenter;
uniform vec3 uRight;
uniform vec3 uUp;
uniform float uHalf;
varying vec3 vDir;
void main() {
  vec3 w = uCenter + (uRight * position.x + uUp * position.y) * uHalf;
  vDir = w - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;

const FS = /* glsl */`
precision highp float;
uniform vec3 uCamLocal;
uniform mat3 uToLocal;
uniform float uTime;
uniform float uFade;
uniform float uExposure;
uniform float uStepK;    // ekrandaki boyuta göre adım ölçeği (büyük = daha az adım)
varying vec3 vDir;

const float RB = ${RB.toFixed(1)};
const float RIN = 1.78;
const float ROUT = 7.8;
const float LENS = 0.62;   // ışın bükme gücü (1 = Schwarzschild)

float hash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float vnoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x),
                 mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
                 mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}

// Azimut boyunca gerilmiş lifli doku
float fibers(float r, float ang) {
  vec3 q = vec3(cos(ang) * 1.6, sin(ang) * 1.6, r * 3.2);
  float n = vnoise(q) * 0.5 + vnoise(q * vec3(2.0, 2.0, 2.9) + 3.1) * 0.3 + vnoise(q * vec3(4.1, 4.1, 7.0) + 7.7) * 0.2;
  float rid = 1.0 - abs(2.0 * vnoise(vec3(cos(ang) * 3.2, sin(ang) * 3.2, r * 11.0) + 11.0) - 1.0);
  float rid2 = 1.0 - abs(2.0 * vnoise(vec3(cos(ang) * 5.0, sin(ang) * 5.0, r * 23.0) + 5.0) - 1.0);
  return clamp(n * n * 1.6 * (0.35 + 0.9 * pow(rid, 4.0) + 0.5 * pow(rid2, 6.0)), 0.0, 1.5);
}

float diskProfile(float r) {
  float inner = smoothstep(RIN - 0.25, RIN + 0.45, r);
  float outer = 1.0 - smoothstep(ROUT * 0.4, ROUT, r);
  float x = RIN / max(r, 0.5);
  return inner * outer * (1.5 * pow(x, 1.9) + 0.06 * x);
}
float hazeProfile(float r) {
  float inner = smoothstep(RIN - 0.25, RIN + 0.45, r);
  float outer = 1.0 - smoothstep(ROUT * 0.5, ROUT, r);
  return inner * outer * pow(RIN / max(r, 0.5), 1.1);
}

vec4 diskSample(vec3 hit, vec3 dir) {
  float r = length(hit.xz);
  if (r < RIN - 0.3 || r > ROUT) return vec4(0.0);
  float ang = atan(hit.z, hit.x);
  float omega = -0.65 * pow(r, -1.5);
  const float T = 14.0;
  float t1 = mod(uTime, T);
  float t2 = mod(uTime + T * 0.5, T);
  float w1 = 1.0 - abs(2.0 * t1 / T - 1.0);
  float f = fibers(r, ang - omega * t1) * w1 + fibers(r, ang - omega * t2 + 2.0) * (1.0 - w1);
  float prof = diskProfile(r);
  float tex = mix(0.12, 1.6, f);
  // Doppler: diskin kameraya doğru gelen yanı daha parlak
  vec3 vd = normalize(vec3(hit.z, 0.0, -hit.x));
  float beta = 0.48 * sqrt(RIN / r);
  float cosT = dot(vd, -dir);
  float gam = inversesqrt(1.0 - beta * beta);
  float g = 1.0 / (gam * (1.0 - beta * cosT));
  float boost = pow(g, 3.2);
  float temp = clamp(pow(RIN / r, 1.15) * mix(0.8, 1.15, g - 0.5), 0.0, 1.2);
  vec3 brown = vec3(0.42, 0.25, 0.13);
  vec3 amber = vec3(0.98, 0.62, 0.30);
  vec3 hot = vec3(1.0, 0.92, 0.80);
  vec3 col = mix(brown, amber, smoothstep(0.25, 0.6, temp));
  col = mix(col, hot, smoothstep(0.62, 1.05, temp));
  float I = prof * tex;
  vec3 em = col * I * boost * 1.55;
  float op = smoothstep(RIN - 0.2, RIN + 0.5, r) * (1.0 - smoothstep(ROUT * 0.35, ROUT * 0.95, r));
  float a = clamp(op * (0.35 + 0.5 * f) + I * 0.5, 0.0, 0.94);
  return vec4(em, a);
}

void main() {
  vec3 ro = uCamLocal;
  vec3 rd = normalize(uToLocal * vDir);
  float b = dot(ro, rd);
  float c = dot(ro, ro) - RB * RB;
  float disc = b * b - c;
  if (disc < 0.0) discard;
  float t0 = max(0.0, -b - sqrt(disc));
  vec3 pos = ro + rd * t0;
  vec3 vel = rd;
  vec3 hv = cross(pos, vel);
  float h2 = dot(hv, hv);
  vec3 C = vec3(0.0);
  float A = 0.0;
  float minR = sqrt(h2);
  bool captured = false;
  float haze = 0.0;
  // disk dışından geçen ışın (zayıf bükme): diske ve sise ulaşamaz, döngüye gerek yok
  bool far = sqrt(h2) > ROUT * 1.08;
  for (int i = 0; i < 150; i++) {
    if (far) break;
    float r = length(pos);
    minR = min(minR, r);
    if (r < 1.0) { captured = true; break; }
    float dt = clamp(0.06 * uStepK * r * sqrt(r), 0.02, 0.85 * uStepK);
    vec3 acc = -1.5 * LENS * h2 * pos / (r * r * r * r * r);
    vec3 vh = vel + 0.5 * dt * acc;
    vec3 np = pos + dt * vh;
    float nr = length(np);
    vec3 nacc = -1.5 * LENS * h2 * np / (nr * nr * nr * nr * nr);
    vel = vh + 0.5 * dt * nacc;
    // ince disk etrafında hacimsel parıltı (yandan bakışta parlak çizgi)
    float rxz = length(np.xz);
    float hz = 0.035 * rxz + 0.025;
    float hz2 = 0.16 * rxz + 0.1;
    haze += (1.0 - A) * dt * hazeProfile(rxz) * (exp(-np.y * np.y / (hz * hz)) * 0.1 + exp(-np.y * np.y / (hz2 * hz2)) * 0.035);
    if (pos.y * np.y < 0.0) {
      float fr = pos.y / (pos.y - np.y);
      vec3 hit = mix(pos, np, fr);
      vec4 d = diskSample(hit, normalize(vel));
      C += (1.0 - A) * d.rgb;
      A += (1.0 - A) * d.a;
    }
    pos = np;
    if (nr > RB && dot(pos, vel) > 0.0) break;
    if (A > 0.985) break;
  }
  if (captured) {
    C += (1.0 - A) * vec3(0.075, 0.066, 0.058);
    A = 1.0;
  }
  C += haze * vec3(1.0, 0.78, 0.52);
  // foton halkası: kritik yörüngeye çok yaklaşan ışınlar
  float bimp = sqrt(h2);
  float bc = LENS > 0.6667 ? 2.598 * LENS : inversesqrt(1.0 - LENS);
  float ring = captured ? 0.0 : exp(-pow((bimp - bc * 1.012) / 0.025, 2.0));
  C += ring * vec3(1.0, 0.88, 0.7) * 0.6;
  // sıcak hale (kontrollü)
  float edge = 1.0 - smoothstep(RB * 0.6, RB * 0.97, minR);
  float glow = captured ? 0.0 : exp(-max(minR - 1.6, 0.0) / 1.6) * 0.15 * edge;
  C += glow * vec3(1.0, 0.72, 0.42);
  C = 1.0 - exp(-C * uExposure);
  gl_FragColor = vec4(C * uFade, A * uFade);
}`;

export function createBlackHole() {
  const uniforms = {
    uCenter: { value: new THREE.Vector3() },
    uRight: { value: new THREE.Vector3(1, 0, 0) },
    uUp: { value: new THREE.Vector3(0, 1, 0) },
    uHalf: { value: 60 },
    uCamLocal: { value: new THREE.Vector3(0, 0, 50) },
    uToLocal: { value: new THREE.Matrix3() },
    uTime: { value: 0 },
    uFade: { value: 0 },
    uExposure: { value: 1.6 },
    uStepK: { value: 1 },
  };
  const geo = new THREE.PlaneGeometry(2, 2);
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: VS, fragmentShader: FS,
    transparent: true, depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;

  // Kara deliğin yönelimi: disk dünya XZ düzlemine yakın, hafif eğik.
  const orient = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.05, 0, -0.1, 'XYZ'));
  const toLocal = new THREE.Matrix3().setFromMatrix4(
    new THREE.Matrix4().makeRotationFromQuaternion(orient.clone().invert()));
  uniforms.uToLocal.value.copy(toLocal);

  const tmp = new THREE.Vector3();
  function update(camera, time, fade, viewH = 1080, quality = 1) {
    uniforms.uTime.value = time;
    uniforms.uFade.value = fade;
    const cam = camera.position;
    tmp.copy(cam).divideScalar(RS).applyMatrix3(toLocal);
    uniforms.uCamLocal.value.copy(tmp);
    const d = cam.length();
    const Rw = RB * RS;
    uniforms.uHalf.value = Rw * d / Math.sqrt(Math.max(d * d - Rw * Rw, 1e-3)) * 1.03;
    // dörtgenin ekrandaki yarı boyu (px): büyüdükçe piksel başına adım azalır
    const halfPx = uniforms.uHalf.value / (d * Math.tan((camera.fov * Math.PI) / 360)) * viewH * 0.5;
    uniforms.uStepK.value = Math.min(2.2, Math.max(1, 0.85 + halfPx / 500)) * quality;
    const e = camera.matrixWorld.elements;
    uniforms.uRight.value.set(e[0], e[1], e[2]).normalize();
    uniforms.uUp.value.set(e[4], e[5], e[6]).normalize();
  }
  return { mesh, update, minCameraDist: RB * RS * 1.25,
    dispose() { geo.dispose(); mat.dispose(); } };
}

// Kara deliğin çevresinde eşmerkezli halkalarda dönen ince noktalar (galaksi düzlemi XY)
const SW_VS = /* glsl */`
attribute float aR;
attribute float aPh;
attribute float aSq;
attribute float aB;
uniform float uTime, uPR, uFade, uSpeed;
varying float vA;
void main() {
  // halkalar her zaman bakış yönüne dik düzlemde: her açıdan eşmerkezli noktalı daireler (kare 05/06)
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float w = uSpeed * 0.3 * pow(aR / 16.0, -1.5);
  float a = aPh + uTime * w;
  vec3 p = (right * cos(a) + up * sin(a) * (1.0 - aSq)) * aR;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float att = clamp(330.0 / max(1.0, -mv.z), 0.85, 1.6);
  gl_PointSize = (2.0 + aB * 1.8) * att * uPR;
  vA = aB * uFade;
}`;
const SW_FS = /* glsl */`
varying float vA;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(p, p);
  if (d2 > 1.0) discard;
  float a = exp(-d2 * 4.0) * (1.0 - d2) * vA;
  gl_FragColor = vec4(vec3(0.97, 0.95, 0.92) * a, a);
}`;

export function createSwarm(rand) {
  const rings = 24, perRing = 230;
  const n = rings * perRing;
  const aR = new Float32Array(n), aPh = new Float32Array(n), aSq = new Float32Array(n), aB = new Float32Array(n);
  let k = 0;
  for (let i = 0; i < rings; i++) {
    const f = i / (rings - 1);
    const base = 12.5 + f * 42 + (rand() - 0.5) * 0.8;     // gölgenin hemen dışından ~5.5 katına
    const sq = rand() * 0.06;
    const fill = 0.42 + 0.5 * (1 - f);                       // içte yoğun, dışa doğru seyrek
    for (let j = 0; j < perRing; j++) {
      aR[k] = base + (rand() - 0.5) * 0.9;
      aPh[k] = rand() * Math.PI * 2;
      aSq[k] = sq;
      aB[k] = rand() < fill ? (0.28 + 0.55 * rand() * rand()) * (1.0 - f * 0.45) : 0;
      k++;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  geo.setAttribute('aR', new THREE.BufferAttribute(aR, 1));
  geo.setAttribute('aPh', new THREE.BufferAttribute(aPh, 1));
  geo.setAttribute('aSq', new THREE.BufferAttribute(aSq, 1));
  geo.setAttribute('aB', new THREE.BufferAttribute(aB, 1));
  const uniforms = { uTime: { value: 0 }, uPR: { value: 1 }, uFade: { value: 0 }, uSpeed: { value: 1 } };
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: SW_VS, fragmentShader: SW_FS,
    transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 3;
  return { points: pts, uniforms, dispose() { geo.dispose(); mat.dispose(); } };
}
