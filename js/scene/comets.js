import * as THREE from 'three';

// Galaksinin dışında farklı eğimlerde büyük dairesel yörüngelerde dolaşan kuyruklu yıldızlar.

const TAIL_N = 96;
const STRANDS = [[0, 1], [-0.32, 0.45], [0.32, 0.45]];  // [yarıçap ofseti, alfa]
const ORBIT_N = 160;

const LINE_VS = /* glsl */`
attribute float aA;
uniform float uFade;
varying float vA;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * w;
  // kameraya çok yakın geçen yay parçalarını söndür (dev elips olmasın)
  vA = aA * uFade * smoothstep(40.0, 120.0, distance(w.xyz, cameraPosition));
}`;
const LINE_FS = /* glsl */`
varying float vA;
void main() { gl_FragColor = vec4(vec3(1.0, 0.98, 0.95) * vA, vA); }`;

export function createComets(rand, count = 8) {
  const comets = [];
  for (let i = 0; i < count; i++) {
    // yörünge düzlemi: kameraya bakan ana düzleme (normal +Z) göre 10°-70° eğim
    const tilt = (0.18 + rand() * 1.05) * (rand() < 0.5 ? -1 : 1);
    const az = rand() * Math.PI * 2;
    const normal = new THREE.Vector3(Math.sin(tilt) * Math.cos(az), Math.sin(tilt) * Math.sin(az), Math.cos(tilt)).normalize();
    const u = new THREE.Vector3(1, 0, 0).cross(normal);
    if (u.lengthSq() < 1e-4) u.set(0, 1, 0).cross(normal);
    u.normalize();
    const v = new THREE.Vector3().crossVectors(normal, u).normalize();
    comets.push({
      u, v,
      radius: 138 + i * 8 + rand() * 12,
      phase: rand() * Math.PI * 2,
      speed: (0.045 + rand() * 0.05) * (rand() < 0.3 ? -1 : 1),
      arc: 0.55 + rand() * 0.55,
    });
  }

  const unif = { uFade: { value: 0 } };
  const mkMat = () => new THREE.ShaderMaterial({
    uniforms: unif, vertexShader: LINE_VS, fragmentShader: LINE_FS,
    transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });

  // Kuyruklar (her karede CPU'da güncellenir)
  const segs = count * (TAIL_N - 1) * STRANDS.length;
  const tailPos = new Float32Array(segs * 6);
  const tailA = new Float32Array(segs * 2);
  for (let st = 0; st < STRANDS.length; st++) {
    for (let c = 0; c < count; c++) {
      for (let k = 0; k < TAIL_N - 1; k++) {
        const s0 = k / (TAIL_N - 1), s1 = (k + 1) / (TAIL_N - 1);
        const idx = ((st * count + c) * (TAIL_N - 1) + k) * 2;
        // yan teller yalnız başa yakın kısımda (kuyruk incelir)
        const w0 = st === 0 ? 1 : Math.pow(1 - s0, 3), w1 = st === 0 ? 1 : Math.pow(1 - s1, 3);
        tailA[idx] = STRANDS[st][1] * w0 * Math.pow(1 - s0, 1.8);
        tailA[idx + 1] = STRANDS[st][1] * w1 * Math.pow(1 - s1, 1.8);
      }
    }
  }
  const tailGeo = new THREE.BufferGeometry();
  const tailAttr = new THREE.BufferAttribute(tailPos, 3);
  tailAttr.setUsage(THREE.DynamicDrawUsage);
  tailGeo.setAttribute('position', tailAttr);
  tailGeo.setAttribute('aA', new THREE.BufferAttribute(tailA, 1));
  const tails = new THREE.LineSegments(tailGeo, mkMat());
  tails.frustumCulled = false;
  tails.renderOrder = 6;

  // Çok soluk tam yörünge çizgileri
  const orbPos = new Float32Array(count * ORBIT_N * 6);
  const orbA = new Float32Array(count * ORBIT_N * 2);
  let o = 0;
  for (const cm of comets) {
    for (let k = 0; k < ORBIT_N; k++) {
      for (const kk of [k, k + 1]) {
        const a = (kk / ORBIT_N) * Math.PI * 2;
        orbPos[o * 3] = (cm.u.x * Math.cos(a) + cm.v.x * Math.sin(a)) * cm.radius;
        orbPos[o * 3 + 1] = (cm.u.y * Math.cos(a) + cm.v.y * Math.sin(a)) * cm.radius;
        orbPos[o * 3 + 2] = (cm.u.z * Math.cos(a) + cm.v.z * Math.sin(a)) * cm.radius;
        orbA[o] = 0.014;
        o++;
      }
    }
  }
  const orbGeo = new THREE.BufferGeometry();
  orbGeo.setAttribute('position', new THREE.BufferAttribute(orbPos, 3));
  orbGeo.setAttribute('aA', new THREE.BufferAttribute(orbA, 1));
  const orbits = new THREE.LineSegments(orbGeo, mkMat());
  orbits.frustumCulled = false;
  orbits.renderOrder = 1;

  // Parlak başlar
  const headPos = new Float32Array(count * 3);
  const headGeo = new THREE.BufferGeometry();
  const headAttr = new THREE.BufferAttribute(headPos, 3);
  headAttr.setUsage(THREE.DynamicDrawUsage);
  headGeo.setAttribute('position', headAttr);
  const headUnif = { uFade: unif.uFade, uPR: { value: 1 } };
  const headMat = new THREE.ShaderMaterial({
    uniforms: headUnif,
    vertexShader: /* glsl */`
      uniform float uPR;
      varying float vN;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * w;
        vN = smoothstep(40.0, 120.0, distance(w.xyz, cameraPosition));
        gl_PointSize = 9.0 * uPR;
      }`,
    fragmentShader: /* glsl */`
      uniform float uFade;
      varying float vN;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0; float d2 = dot(p, p);
        if (d2 > 1.0) discard;
        float a = (exp(-d2 * 22.0) + exp(-d2 * 5.0) * 0.25) * (1.0 - d2) * uFade * vN;
        gl_FragColor = vec4(vec3(1.0, 0.98, 0.95) * a, a);
      }`,
    transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });
  const heads = new THREE.Points(headGeo, headMat);
  heads.frustumCulled = false;
  heads.renderOrder = 7;

  const group = new THREE.Group();
  group.add(orbits, tails, heads);

  function point(cm, a, out, off, dr = 0) {
    const c = Math.cos(a), s = Math.sin(a), rr = cm.radius + dr;
    out[off] = (cm.u.x * c + cm.v.x * s) * rr;
    out[off + 1] = (cm.u.y * c + cm.v.y * s) * rr;
    out[off + 2] = (cm.u.z * c + cm.v.z * s) * rr;
  }

  function update(time, fade, pr) {
    unif.uFade.value = fade;
    headUnif.uPR.value = pr;
    for (let c = 0; c < count; c++) {
      const cm = comets[c];
      const head = cm.phase + cm.speed * time;
      const dir = Math.sign(cm.speed);
      point(cm, head, headPos, c * 3);
      for (let st = 0; st < STRANDS.length; st++) {
        const dr = STRANDS[st][0];
        for (let k = 0; k < TAIL_N - 1; k++) {
          const idx = ((st * count + c) * (TAIL_N - 1) + k) * 6;
          const a0 = head - dir * cm.arc * (k / (TAIL_N - 1));
          const a1 = head - dir * cm.arc * ((k + 1) / (TAIL_N - 1));
          point(cm, a0, tailPos, idx, dr);
          point(cm, a1, tailPos, idx + 3, dr);
        }
      }
    }
    tailAttr.needsUpdate = true;
    headAttr.needsUpdate = true;
  }

  return {
    group, update,
    dispose() { tailGeo.dispose(); orbGeo.dispose(); headGeo.dispose(); tails.material.dispose(); orbits.material.dispose(); headMat.dispose(); },
  };
}
