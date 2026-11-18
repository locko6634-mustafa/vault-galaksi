import * as THREE from 'three';
import { rng } from './layout.js';

// Arka plan: saf siyah üstünde soluk, renksiz, yavaş süzülen duman + seyrek toz yıldızlar.
// Duman ucuzdur: açılışta bir kez CPU'da üretilen iki gürültü dokusu ve birkaç büyük sprite.

function makeSmokeTexture(seed, size = 256) {
  const r = rng(seed);
  // periyodik değer gürültüsü ızgaraları (oktav başına)
  const octaves = [4, 8, 16, 32, 64].map((n) => {
    const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) g[i] = r();
    return { n, g };
  });
  const sample = ({ n, g }, x, y) => {
    const fx = x * n, fy = y * n;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    let tx = fx - x0, ty = fy - y0;
    tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
    const x1 = (x0 + 1) % n, y1 = (y0 + 1) % n, xa = x0 % n, ya = y0 % n;
    const a = g[ya * n + xa], b = g[ya * n + x1], c = g[y1 * n + xa], d = g[y1 * n + x1];
    const top = a + (b - a) * tx, bot = c + (d - c) * tx;
    return top + (bot - top) * ty;
  };
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      let s = 0, a = 0.5;
      for (const o of octaves) { s += a * sample(o, u, v); a *= 0.5; }
      // yumuşak kenar: sprite sınırı görünmesin
      const dx = u - 0.5, dy = v - 0.5;
      const edge = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) * 2);
      const m = edge * edge * (3 - 2 * edge);
      let c = Math.max(0, Math.min(1, (s - 0.38) / 0.34));
      c = c * c * (3 - 2 * c);
      const i = (y * size + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(c * m * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

export function createBackdrop(rand) {
  const textures = [makeSmokeTexture('duman-a'), makeSmokeTexture('duman-b')];
  // Duman dünya uzayında, galaksinin çok gerisinde bir kabukta durur (kamera en fazla ~1100 uzakta):
  // döndürünce hafif paralaks verir, her zaman galaksinin arkasında kalır.
  const smoke = new THREE.Group();
  const sprites = [];
  const SHELL = 1700, N = 20;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2, rr = Math.sqrt(1 - y * y), th = i * golden;
    const dx = Math.cos(th) * rr + (rand() - 0.5) * 0.25, dy = y + (rand() - 0.5) * 0.25, dz = Math.sin(th) * rr + (rand() - 0.5) * 0.25;
    const L = Math.hypot(dx, dy, dz);
    // geniş ölçekli yoğunluk: bazı yönler daha bulutlu (kare 03/06'daki gibi bir yan daha yoğun)
    const dens = Math.max(0, 0.5 + 0.5 * Math.sin(dx / L * 2.1 + dy / L * 1.3 + 0.7) * Math.cos(dz / L * 1.7 - 0.4));
    const mat = new THREE.SpriteMaterial({
      map: textures[i % 2], color: 0xb0b0b0, transparent: true, opacity: 0,
      depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      rotation: rand() * Math.PI * 2,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.set(dx / L * SHELL, dy / L * SHELL, dz / L * SHELL);
    const scale = 2000 + rand() * 1000;
    sp.scale.set(scale, scale * (0.75 + rand() * 0.4), 1);
    sp.renderOrder = -10;
    sp.frustumCulled = false;
    sprites.push({ mat, base: 0.03 + 0.62 * dens * dens, spin: (rand() - 0.5) * 0.01 });
    smoke.add(sp);
  }

  // uzak toz yıldızlar
  const nd = 2600;
  const pos = new Float32Array(nd * 3), b = new Float32Array(nd);
  for (let i = 0; i < nd; i++) {
    const u = rand() * 2 - 1, t = rand() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    pos[i * 3] = Math.cos(t) * s * 2000; pos[i * 3 + 1] = u * 2000; pos[i * 3 + 2] = Math.sin(t) * s * 2000;
    b[i] = 0.12 + 0.45 * Math.pow(rand(), 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aB', new THREE.BufferAttribute(b, 1));
  const dustUniforms = { uPR: { value: 1 }, uFade: { value: 0 } };
  const dustMat = new THREE.ShaderMaterial({
    uniforms: dustUniforms,
    vertexShader: /* glsl */`
      attribute float aB; uniform float uPR, uFade; varying float vA;
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = (1.2 + aB * 1.5) * uPR;
        vA = aB * uFade;
      }`,
    fragmentShader: /* glsl */`
      varying float vA;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0; float d2 = dot(p, p);
        if (d2 > 1.0) discard;
        float a = exp(-d2 * 3.0) * (1.0 - d2) * vA;
        gl_FragColor = vec4(vec3(a), a);
      }`,
    transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });
  const far = new THREE.Points(geo, dustMat);
  far.frustumCulled = false;
  far.renderOrder = -9;

  return {
    nebula: smoke, far,
    // animate=false iken duman durur (düşük güç / azaltılmış hareket)
    update(camera, dt, fade, animate) {
      far.position.copy(camera.position).multiplyScalar(0.9);
      for (const s of sprites) {
        s.mat.opacity = s.base * fade;
        if (animate) s.mat.rotation += s.spin * dt;
      }
    },
    setPR(pr) { dustUniforms.uPR.value = pr; },
    setFade(f) { dustUniforms.uFade.value = f; },
    dispose() {
      for (const s of sprites) s.mat.dispose();
      for (const t of textures) t.dispose();
      geo.dispose(); dustMat.dispose();
    },
  };
}
