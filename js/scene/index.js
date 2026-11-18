import * as THREE from 'three';
import { normalizeData, computeLayout, rng, GALAXY_R } from './layout.js';
import { createStars, createStarUniforms } from './stars.js';
import { createBlackHole, createSwarm, RS } from './blackhole.js';
import { createBackdrop } from './backdrop.js';
import { createComets } from './comets.js';
import { injectStyle, createLabels } from './labels.js';

const FOV = 45;
const HOME_PHI = 0.1;
const AUTO_SPEED = 0.03;      // rad/s
const MAX_DIST = 1100;
const FPS_NORMAL = 60;
const FPS_LOW = 30;
const FPS_AMBIENT = 30;       // 20 sn girdi yoksa (yavaş otomatik dönüş)
const AMBIENT_AFTER = 8000;   // ms
const PICK_INTERVAL = 33;     // ms (~30 Hz fare seçimi)
const HALF_FOV_TAN = Math.tan((FOV * Math.PI) / 360);
const DY_STEPS = [0, 0.55, -0.55, 1, -1, 1.5, -1.5];

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export function createGalaxy(container, data, callbacks = {}) {
  injectStyle();
  const cb = callbacks || {};
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';

  // --- Renderer / sahne ---
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance',
    preserveDrawingBuffer: !!cb._preserveDrawingBuffer });
  renderer.setClearColor(0x000000, 1);
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  const canvas = renderer.domElement;
  canvas.className = 'gx-canvas';
  canvas.tabIndex = 0;
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 6000);

  const R = rng('vault-galaksi');
  const backdrop = createBackdrop(R);
  const starUniforms = createStarUniforms();
  const bh = createBlackHole();
  const swarm = createSwarm(R);
  const comets = createComets(R, 8);
  scene.add(backdrop.nebula, backdrop.far, comets.group, bh.mesh, swarm.points);

  // --- Veriye bağlı parçalar (setData ile yeniden kurulur) ---
  let norm, layout, groupByKey, starObjs = null, labels = null, sp = [];
  // Yıldızların `page` alanı yerleşim sırasındaki indekstir (grup → kimlik), norm.pages sırası değil
  let pageAt = [];
  const labelHandlers = {
    onGroup: (key) => { markInteract(); api.focusGroup(key); },
    // Pano açmak arayüzün işi; geri çağrı verilmediyse eski davranış: genel görünüme dön
    onHome: () => { markInteract(); if (cb.onHome) cb.onHome(); else api.reset(); },
  };
  function buildData(d) {
    norm = normalizeData(d);
    layout = computeLayout(norm);
    groupByKey = new Map(layout.groupMeta.map((g) => [g.key, g]));
    sp = layout.stars;
    pageAt = [];
    for (const info of layout.pageInfo.values()) pageAt[info.index] = info.page;
    if (starObjs) {
      for (const o of [starObjs.stars, starObjs.dust, starObjs.lines]) {
        scene.remove(o); o.geometry.dispose(); o.material.dispose();
      }
    }
    starObjs = createStars(layout, starUniforms);
    scene.add(starObjs.dust, starObjs.lines, starObjs.stars);
    const wasShown = labels ? labels.layer.classList.contains('gx-in') : false;
    labels?.dispose();
    labels = createLabels(container, layout.groupMeta, labelHandlers);
    for (const it of labels.items) { it.w = 0; it.h = 0; it.lx = NaN; it.ly = NaN; it.lo = -1; it.lv = null; }
    if (wasShown) labels.show();
    // Hap da yeniden yaratıldı; önbellek kalırsa yeni öğe konumlanmadan (0,0) kalır
    homeBox.lx = NaN; homeBox.ly = NaN; homeBox.lv = null; homeBox.lo = -1;
    labelsMeasured = false;
  }
  let labelsMeasured = false;
  let labelsDirty = true;

  // --- Kamera / durum ---
  const st = {
    theta: 0, phi: HOME_PHI, dist: 330, distGoal: 330,
    target: new THREE.Vector3(),
    vTheta: 0, vPhi: 0,
    paused: false, dragging: false, interacted: false,
    tween: null,
    focusKey: null, dimGoal: 0, selPage: -1, hoverPage: -1,
    hover: -1,
    active: true, lowPower: false, background: false,
  };
  let width = 1, height = 1, pr = 1, prCap = 2, bhQuality = 1;

  function homeDist() {
    const aspect = width / Math.max(1, height);
    const fitV = (GALAXY_R * 1.05) / (0.86 * HALF_FOV_TAN);
    const fitH = (GALAXY_R * 1.05) / (0.86 * HALF_FOV_TAN * aspect);
    return Math.min(MAX_DIST, Math.max(fitV, fitH));
  }

  function resize() {
    width = Math.max(1, container.clientWidth);
    height = Math.max(1, container.clientHeight);
    pr = Math.min(window.devicePixelRatio || 1, 2, prCap);
    renderer.setPixelRatio(pr);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    starUniforms.uPR.value = pr;
    swarm.uniforms.uPR.value = pr;
    backdrop.setPR(pr);
    labelsDirty = true;                  // duraklatılmışken de etiketler yeni boyuta göre yerleşsin
    invalidate();
  }

  function applyCamera() {
    const cp = Math.cos(st.phi);
    camera.position.set(
      st.target.x + st.dist * Math.sin(st.theta) * cp,
      st.target.y + st.dist * Math.sin(st.phi),
      st.target.z + st.dist * Math.cos(st.theta) * cp,
    );
    // kamera kara deliğin sınır küresine girmesin
    const d = camera.position.length();
    if (d < bh.minCameraDist) camera.position.multiplyScalar(bh.minCameraDist / Math.max(d, 1e-3));
    camera.lookAt(st.target);
    camera.updateMatrixWorld();
  }

  const tweenFrom = { theta: 0, phi: 0, dist: 0, target: new THREE.Vector3() };
  function flyTo(goal, dur = 1.7) {
    tweenFrom.theta = st.theta; tweenFrom.phi = st.phi; tweenFrom.dist = st.dist;
    tweenFrom.target.copy(st.target);
    st.tween = { t: 0, dur, from: tweenFrom, to: goal };
    st.vTheta = st.vPhi = 0;
    invalidate();
  }
  // hedef açıyı mevcut açıya en yakın 2π katına taşı (gereksiz tam tur dönmesin)
  const nearAngle = (a) => a + Math.round((st.theta - a) / (Math.PI * 2)) * Math.PI * 2;

  function markInteract() {
    if (!st.interacted) { st.interacted = true; cb.onInteract?.(); }
  }

  // --- Girdi ---
  let down = null;
  let pickPending = false, pickX = 0, pickY = 0, lastPick = 0;
  // İmleç → sahne koordinatı (CSS px). Tuval transform/zoom ile ölçeklenmişse ekrandaki
  // kutu `width`'ten farklıdır; oranlanmazsa seçim yanlış yıldıza düşer.
  const local = { x: 0, y: 0 };
  function toLocal(e) {
    const rect = canvas.getBoundingClientRect();
    local.x = (e.clientX - rect.left) * (rect.width > 0 ? width / rect.width : 1);
    local.y = (e.clientY - rect.top) * (rect.height > 0 ? height / rect.height : 1);
  }
  function onPointerDown(e) {
    if (e.button !== 0) return;
    canvas.setPointerCapture?.(e.pointerId);
    down = { lx: e.clientX, ly: e.clientY, moved: 0 };
    st.dragging = true;
    st.vTheta = st.vPhi = 0;
    invalidate();
  }
  function onPointerMove(e) {
    if (down) {
      const dx = e.clientX - down.lx, dy = e.clientY - down.ly;
      down.lx = e.clientX; down.ly = e.clientY;
      down.moved += Math.abs(dx) + Math.abs(dy);
      if (down.moved > 4) {
        if (st.tween) st.tween = null;
        markInteract();
        const k = 0.0052;
        st.theta -= dx * k; st.phi = clamp(st.phi + dy * k, -1.45, 1.45);
        st.vTheta = -dx * k * 60; st.vPhi = dy * k * 60;
        if (st.hover >= 0) setHover(-1);
        invalidate();
      }
      return;
    }
    if (e.target !== canvas) return;
    toLocal(e);
    pickX = local.x; pickY = local.y;
    st.hoverLock = false;
    pickPending = true;
    invalidate();
  }
  function onPointerUp(e) {
    if (!down) return;
    const click = down.moved <= 4;
    down = null;
    st.dragging = false;
    if (click && e.target === canvas) {
      toLocal(e);
      const i = pick(local.x, local.y);
      if (i >= 0) {
        const s = sp[i];
        markInteract();
        cb.onPageClick?.(pageAt[s.page].id, s.idea);
      }
    }
    invalidate();
  }
  function onLeave() { pickPending = false; if (!down && st.hover >= 0) setHover(-1); invalidate(); }
  function onWheel(e) {
    e.preventDefault();
    markInteract();
    if (st.tween && st.tween.to.dist !== undefined) { st.distGoal = st.tween.to.dist; st.tween.to.dist = undefined; }
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    st.distGoal = clamp(st.distGoal * Math.exp(dy * 0.0011), 20, MAX_DIST);
    invalidate();
  }
  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  // --- Yıldız seçimi (CPU izdüşümü, ayırmasız) ---
  const proj = new THREE.Vector3();
  const camFwd = new THREE.Vector3();
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  // Yıldız shader'ındaki bhClear'ın CPU karşılığı: kara delik arkasında/önünde soluklaşma
  function bhVis(px, py, pz) {
    const c = camera.position, cl = Math.max(c.length(), 1e-3);
    const dx = -c.x / cl, dy = -c.y / cl, dz = -c.z / cl;
    const rx = px - c.x, ry = py - c.y, rz = pz - c.z;
    const t = rx * dx + ry * dy + rz * dz;
    if (t <= 1) return 1;
    const ox = rx - dx * t, oy = ry - dy * t, oz = rz - dz * t;
    const perp = Math.sqrt(ox * ox + oy * oy + oz * oz) * cl / t;
    if (t >= cl) { const r = starUniforms.uShadowR.value; return sstep(r * 1.05, r * 1.45, perp); }
    const r = starUniforms.uClearR.value;
    return 0.12 + 0.88 * sstep(r * 0.55, r * 1.25, perp);
  }
  // Ekranda imlecin üstünde görünen yıldızı seçer: çizilen boyut, parlaklık ve kara delik
  // maskesi hesaba katılır; yalnız merkeze en yakını almak yoğun bölgede arkadaki/sönük
  // yıldızı seçip kamerayı yanlış yere götürüyordu.
  function pick(mx, my) {
    let best = -1, bs = Infinity;
    const fk = st.focusKey ? groupByKey.get(st.focusKey).index : -1;
    camera.getWorldDirection(camFwd);
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    for (let i = 0; i < sp.length; i++) {
      const s = sp[i];
      if (fk >= 0 && s.group !== fk) continue;
      const depth = (s.x - cx) * camFwd.x + (s.y - cy) * camFwd.y + (s.z - cz) * camFwd.z;
      if (depth <= camera.near) continue;
      proj.set(s.x, s.y, s.z).project(camera);
      const x = (proj.x * 0.5 + 0.5) * width, y = (-proj.y * 0.5 + 0.5) * height;
      const dx = x - mx, dy = y - my;
      if (dx > 40 || dx < -40 || dy > 40 || dy < -40) continue;
      const vis = bhVis(s.x, s.y, s.z) * s.bright;
      if (vis < 0.12) continue;                      // gölgede/maskede görünmeyen yıldız tıklanmaz
      // gl_PointSize ile aynı ölçek (CSS px); parlak çekirdek yaklaşık yarıçapın yarısı
      const att = clamp(330 / Math.max(1, depth), 0.8, 1.7);
      const hitR = Math.max(7, s.size * att * 0.3 + 4);
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > hitR) continue;
      const score = (d / hitR + 0.15) / (0.35 + vis) + depth * 1e-5;   // yakın + parlak + öndeki kazanır
      if (score < bs) { bs = score; best = i; }
    }
    setHover(best, mx, my);
    return best;
  }
  function setHover(i, mx, my) {
    st.hover = i;
    if (i < 0) {
      labels.hideTip();
      canvas.style.cursor = '';
      st.hoverPage = -1;
      return;
    }
    const s = sp[i];
    const page = pageAt[s.page];
    const idea = page.ideas[s.idea] || {};
    const text = (idea.title && String(idea.title).trim()) || page.title;
    labels.showTip(text, mx, my, width);
    canvas.style.cursor = 'pointer';
    st.hoverPage = s.page;
  }

  // --- Etiket yerleşimi (ayırmasız; DOM yalnız değişince) ---
  const scr = { x: 0, y: 0, ok: false };
  function toScreen(x, y, z) {
    proj.set(x, y, z).project(camera);
    scr.x = (proj.x * 0.5 + 0.5) * width; scr.y = (-proj.y * 0.5 + 0.5) * height; scr.ok = proj.z < 1;
    return scr;
  }
  const MAX_BOX = 64;
  const boxes = new Float32Array(MAX_BOX * 4);
  let nBoxes = 0;
  const pushBox = (a, b, c, d) => {
    if (nBoxes >= MAX_BOX) return;
    const o = nBoxes * 4; boxes[o] = a; boxes[o + 1] = b; boxes[o + 2] = c; boxes[o + 3] = d; nBoxes++;
  };
  const hitBox = (a, b, c, d) => {
    for (let i = 0; i < nBoxes; i++) {
      const o = i * 4;
      if (a < boxes[o + 2] && c > boxes[o] && b < boxes[o + 3] && d > boxes[o + 1]) return true;
    }
    return false;
  };
  const order = [];
  const homeBox = { w: 70, h: 22, lx: NaN, ly: NaN, lv: null, lo: -1, el: null };
  function place(item, x, y, visible, op) {
    // yarım piksele yuvarla; değişmediyse DOM'a dokunma
    const rx = Math.round(x * 2) / 2, ry = Math.round(y * 2) / 2, ro = Math.round(op * 50) / 50;
    if (rx === item.lx && ry === item.ly && visible === item.lv && ro === item.lo) return;
    item.lx = rx; item.ly = ry; item.lv = visible; item.lo = ro;
    labels.setPos(item.el, rx, ry, visible, ro);
  }
  function updateLabels() {
    if (!labelsMeasured) {
      for (const it of labels.items) { it.w = it.el.offsetWidth; it.h = it.el.offsetHeight; }
      homeBox.w = labels.home.offsetWidth || 70; homeBox.h = labels.home.offsetHeight || 22;
      labelsMeasured = labels.items.every((it) => it.w > 0) && homeBox.w > 0;
      for (const it of labels.items) { if (!it.w) it.w = 80; if (!it.h) it.h = 30; }
    }
    homeBox.el = labels.home;
    nBoxes = 0;
    const camD = camera.position.length();
    // "Ana Sayfa": kara deliğin gölgesinin hemen altında
    const c = toScreen(0, 0, 0);
    const cx = c.x, cy = c.y, cok = c.ok;
    const pxPerUnit = height / (2 * HALF_FOV_TAN * camD);
    const hy = cy + 2.25 * RS * pxPerUnit + 12;
    place(homeBox, cx, hy, cok, 1);
    if (cok) {
      pushBox(cx - homeBox.w / 2 - 4, hy - homeBox.h / 2 - 2, cx + homeBox.w / 2 + 4, hy + homeBox.h / 2 + 2);
      const br = 2.0 * RS * pxPerUnit;      // kara deliğin kendisi
      pushBox(cx - br * 2.2, cy - br, cx + br * 2.2, cy + br);
    }
    // yakındaki etiket önceliklidir; çakışan kaydırılır, yer yoksa soluklaşır
    order.length = 0;
    for (const it of labels.items) {
      const g = it.g.centroid;
      const p = toScreen(g[0], g[1], g[2]);
      it.sx = p.x; it.sy = p.y; it.sok = p.ok;
      const dx = camera.position.x - g[0], dy = camera.position.y - g[1], dz = camera.position.z - g[2];
      it.depth = Math.sqrt(dx * dx + dy * dy + dz * dz);
      order.push(it);
    }
    order.sort(byDepth);
    for (let k = 0; k < order.length; k++) {
      const it = order[k];
      if (!it.sok) { place(it, it.sx, it.sy, false, 0); continue; }
      const w = it.w + 6, h = it.h + 2;
      const rel = (it.depth - camD) / GALAXY_R;      // -1 ön ... +1 arka
      let op = clamp(0.92 - 0.35 * rel, 0.5, 1);
      if (rel > 0.15) op *= 0.82;                    // kara deliğin arkasında
      let placedDy = NaN;
      for (let j = 0; j < DY_STEPS.length; j++) {
        const dy = DY_STEPS[j] * h;
        const a = it.sx - w / 2, b = it.sy + dy - h / 2;
        if (!hitBox(a, b, a + w, b + h)) { placedDy = dy; pushBox(a, b, a + w, b + h); break; }
      }
      if (placedDy === placedDy) place(it, it.sx, it.sy + placedDy, true, op);
      else place(it, it.sx, it.sy, true, op * 0.1);
    }
  }

  // --- Döngü ---
  let time = 0, fadeT = 0, raf = 0, disposed = false;
  let lastFrame = 0, lastRender = 0, nextDue = 0;
  let fpsFrames = 0, fpsStart = 0, slowSeconds = 0;
  let needsRender = true;
  // talep: bir sonraki kareyi öne çek (en fazla 60 fps)
  function invalidate() { needsRender = true; nextDue = Math.min(nextDue, lastRender + 1000 / FPS_NORMAL); ensureLoop(); }

  let focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
  let lastInput = performance.now();
  // odak dışı pencerede yalnız fare üstündeyken kısa süre çiz (hover), sonra dur
  const running = () => !disposed && st.active && !document.hidden &&
    (focused || st.background || performance.now() - lastInput < 3000);
  function ensureLoop() {
    if (!raf && running()) {
      lastFrame = lastRender = nextDue = performance.now();
      fpsStart = lastRender; fpsFrames = 0; fpsZeroSent = false;
      raf = requestAnimationFrame(frame);
    }
  }
  function stopLoop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } loopStopped(); }
  // döngü durunca arayüzdeki fps göstergesi bayat kalmasın
  let fpsZeroSent = false;
  function loopStopped() { if (!fpsZeroSent) { fpsZeroSent = true; cb.onFps?.(0); } }

  // Hareket var mı? (yoksa duraklatılmış sahne düşük hızda ya da talep üzerine çizilir)
  function isIdle() {
    return (st.paused || reduced) && !st.dragging && !st.tween && fadeT >= 1 &&
      Math.abs(st.vTheta) < 1e-3 && Math.abs(st.vPhi) < 1e-3 &&
      Math.abs(st.distGoal - st.dist) < 0.05 &&
      Math.abs(starUniforms.uDim.value - st.dimGoal) < 0.003 &&
      Math.abs(starUniforms.uHl.value - ((st.hoverPage >= 0 || st.selPage >= 0) ? 1 : 0)) < 0.01;
  }

  function frame(now) {
    raf = 0;
    if (!running()) return;
    const idle = isIdle();
    // duraklatılmış + hareketsiz: yalnız talep üzerine çiz (döngü durur, CPU/GPU ~0)
    if (idle && !needsRender && !pickPending) { loopStopped(); return; }
    raf = requestAnimationFrame(frame);
    // kare temposu: hedef ızgarasına göre (60 Hz ekranda her kare, 144 Hz ekranda ~60 fps)
    const ambient = now - lastInput > AMBIENT_AFTER;
    const fpsTarget = (st.lowPower || ambient) ? FPS_LOW : FPS_NORMAL;
    const interval = 1000 / fpsTarget;
    if (now < nextDue - 2) return;
    nextDue = now - nextDue > interval ? now + interval : nextDue + interval;
    const dt = Math.min((now - lastRender) / 1000, 0.1);
    lastRender = now;
    needsRender = false;
    if (pickPending && now - lastPick >= PICK_INTERVAL) {
      pickPending = false; lastPick = now;
      pick(pickX, pickY);
    } else if (pickPending) needsRender = true;
    tick(dt);
    measureFps(now, idle || fpsTarget !== FPS_NORMAL);
  }

  function measureFps(now, idle) {
    fpsFrames++;
    const span = now - fpsStart;
    if (span < 1000) return;
    const fps = (fpsFrames * 1000) / span;
    fpsFrames = 0; fpsStart = now;
    cb.onFps?.(Math.round(fps));
    // uyarlanabilir kalite: tam hız hedeflenirken 3 sn üst üste < 50 ise DPR'ı düşür (geri yükseltme yok)
    if (!idle && !st.lowPower && fps < 50) {
      if (++slowSeconds >= 3) {
        slowSeconds = 0;
        if (pr > 1) { prCap = Math.max(1, pr - 0.25); resize(); }
        else if (bhQuality < 1.8) bhQuality += 0.4;   // DPR tabanda: kara delik adımlarını seyrelt
      }
    } else slowSeconds = 0;
  }

  const lastCam = new THREE.Vector3();
  function tick(dt) {
    if (!st.paused && !reduced) time += dt;   // duraklatmada / azaltılmış harekette kuyruklu yıldız/disk/parçacıklar durur
    fadeT = Math.min(1, fadeT + dt / 2.6);
    const fade = easeInOut(fadeT);

    // kamera
    if (st.tween) {
      const tw = st.tween;
      tw.t += dt / tw.dur;
      const k = easeInOut(Math.min(1, tw.t));
      st.theta = lerp(tw.from.theta, tw.to.theta, k);
      st.phi = lerp(tw.from.phi, tw.to.phi, k);
      if (tw.to.dist !== undefined) { st.dist = lerp(tw.from.dist, tw.to.dist, k); st.distGoal = st.dist; }
      st.target.lerpVectors(tw.from.target, tw.to.target, k);
      if (tw.t >= 1) st.tween = null;
    } else if (!st.dragging) {
      st.theta += st.vTheta * dt;
      st.phi = clamp(st.phi + st.vPhi * dt, -1.45, 1.45);
      const damp = Math.exp(-dt * 4.5);
      st.vTheta *= damp; st.vPhi *= damp;
      if (Math.abs(st.vTheta) < 1e-4) st.vTheta = 0;
      if (Math.abs(st.vPhi) < 1e-4) st.vPhi = 0;
      if (!st.paused && !reduced) st.theta += AUTO_SPEED * dt;
    }
    if (!st.tween || st.tween.to.dist === undefined) {
      st.dist += (st.distGoal - st.dist) * (1 - Math.exp(-dt * 7));
    }
    applyCamera();

    // odak / vurgu animasyonları
    const du = starUniforms.uDim;
    du.value += (st.dimGoal - du.value) * (1 - Math.exp(-dt * 4));
    if (st.dimGoal === 0 && du.value < 0.003) { du.value = 0; starUniforms.uFocus.value = -1; }
    // seçili sayfa uçuşu sürerken (ya da fare kıpırdamadıkça) fare altındaki başka sayfa vurguyu çalmaz
    const hp = (st.hoverPage >= 0 && !(st.hoverLock && st.selPage >= 0)) ? st.hoverPage : st.selPage;
    if (hp >= 0) starUniforms.uHlPage.value = hp;
    starUniforms.uHl.value += ((hp >= 0 ? 1 : 0) - starUniforms.uHl.value) * (1 - Math.exp(-dt * 10));

    const animate = !st.lowPower && !reduced;
    starUniforms.uTwinkle.value = animate ? 1 : 0;
    starUniforms.uTime.value = time;
    starUniforms.uFade.value = fade;
    swarm.uniforms.uTime.value = time;
    swarm.uniforms.uFade.value = fade;
    swarm.uniforms.uSpeed.value = 1;
    backdrop.update(camera, dt, fade * 1.0, animate);
    backdrop.setFade(fade);
    bh.update(camera, time, fade, height * pr, bhQuality);
    // grup odağında kuyruklu yıldızlar ve yörüngeler neredeyse söner (kare 06)
    comets.update(time, fade * (1 - 0.9 * starUniforms.uDim.value), pr);

    renderer.render(scene, camera);
    // etiketler yalnız kamera değiştiyse (ya da ölçüm/veri değiştiyse) yeniden yerleşir
    if (!lastCam.equals(camera.position) || !labelsMeasured || labelsDirty) {
      lastCam.copy(camera.position);
      labelsDirty = false;
      updateLabels();
    }
  }


  function onVisibility() { if (document.hidden) stopLoop(); else invalidate(); }
  document.addEventListener('visibilitychange', onVisibility);
  // pencere odak dışıyken son kare ekranda kalır, döngü durur
  function onBlur() { focused = false; if (!st.background) stopLoop(); }
  function onFocus() { focused = true; invalidate(); }
  window.addEventListener('blur', onBlur);
  window.addEventListener('focus', onFocus);
  // kullanıcı girdisi: 30 fps ortam modundan anında 60'a dön
  function onAnyInput() {
    const was = performance.now() - lastInput > AMBIENT_AFTER;
    lastInput = performance.now();
    if (was) { nextDue = 0; invalidate(); }
  }
  for (const ev of ['pointermove', 'pointerdown', 'wheel', 'keydown']) window.addEventListener(ev, onAnyInput, { passive: true, capture: true });

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => resize()) : null;
  ro?.observe(container);
  window.addEventListener('resize', resize);

  function setFocus(key) {
    const prev = st.focusKey;
    st.focusKey = key;
    if (key) {
      starUniforms.uFocus.value = groupByKey.get(key).index;
      st.dimGoal = 1;
    } else {
      st.dimGoal = 0;
    }
    labels.setHidden(!!key);
    if (prev !== key) cb.onGroupFocus?.(key);
    invalidate();
  }

  // --- İlk kurulum ---
  buildData(data);
  resize();
  st.dist = st.distGoal = homeDist();
  canvas.classList.add('gx-in');
  setTimeout(() => { if (!disposed) { labels.show(); invalidate(); } }, 30);
  ensureLoop();

  // Sayfanın (ya da fikrinin) yıldız konumu; yoksa sayfa merkezi
  function pageTarget(info, ideaIndex) {
    const star = Number.isInteger(ideaIndex) && ideaIndex >= 0 && ideaIndex < info.count ? sp[info.firstStar + ideaIndex] : null;
    const target = star ? new THREE.Vector3(star.x, star.y, star.z) : new THREE.Vector3(info.center[0], info.center[1], info.center[2]);
    return { target, star };
  }

  const api = {
    focusGroup(key) {
      const g = groupByKey.get(key);
      if (!g) return;
      setHover(-1);
      st.selPage = -1;
      setFocus(key);
      const c = new THREE.Vector3(g.centroid[0], g.centroid[1], g.centroid[2]);
      const len = Math.max(1, c.length());
      // grubun önüne, kara deliği de kadrajda tutacak hafif yan açıdan bak
      const gTheta = Math.atan2(c.x, c.z), gPhi = Math.asin(clamp(c.y / len, -1, 1));
      const target = c.multiplyScalar(0.55);
      const dist = clamp(g.extent * 2.6 + 70, 170, homeDist() * 0.95);
      flyTo({ theta: nearAngle(gTheta + 0.5), phi: clamp(gPhi * 0.7, -0.95, 0.95), dist, target });
    },
    // ideaIndex verilirse kamera o fikrin yıldızına, yoksa sayfanın merkezine gider
    focusPage(pageId, ideaIndex = null) {
      const info = layout.pageInfo.get(String(pageId));
      if (!info) return;
      setHover(-1);
      st.hoverLock = true;
      setFocus(info.group);
      st.selPage = info.index;
      st.selIdea = ideaIndex;
      const { target, star } = pageTarget(info, ideaIndex);
      // Kameranın hedefe bakış yönü: merkezden dışarı (radyal) bakınca kara delik tam yıldızın
      // arkasına düşüyor, parlak disk seçilen yıldızı yutuyordu. Ağırlıklı olarak teğet yönden
      // bak; teğeti kameranın şimdiki tarafından seç ki uçuş kısa kalsın.
      const radial = target.clone();
      if (radial.lengthSq() < 1e-6) radial.set(0, 0, 1); else radial.normalize();
      const side = camera.position.clone().sub(target);
      side.addScaledVector(radial, -side.dot(radial));
      if (side.lengthSq() < 1e-6) side.crossVectors(radial, Math.abs(radial.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0));
      side.normalize();
      const n = radial.multiplyScalar(0.45).addScaledVector(side, 0.9).normalize();
      n.y = clamp(n.y, -0.85, 0.85);   // phi kutup yakınına düşmesin
      const pTheta = Math.atan2(n.x, n.z), pPhi = Math.asin(clamp(n.y / n.length(), -1, 1));
      // yakın dur: üst üste binen komşu sayfaların yıldızları ayrışsın
      const dist = star ? 32 : clamp(info.radius * 8, 40, 64);
      flyTo({ theta: nearAngle(pTheta), phi: pPhi, dist, target });
    },
    reset() {
      st.selPage = -1;
      setFocus(null);
      flyTo({ theta: nearAngle(0), phi: HOME_PHI, dist: homeDist(), target: new THREE.Vector3() }, 1.8);
    },
    zoom(factor) {
      if (!(factor > 0)) return;
      if (st.tween && st.tween.to.dist !== undefined) { st.distGoal = st.tween.to.dist; st.tween.to.dist = undefined; }
      st.distGoal = clamp(st.distGoal / factor, 20, MAX_DIST);
      invalidate();
    },
    setPaused(p) { st.paused = !!p; invalidate(); },
    isPaused() { return st.paused; },
    // Açıksa pencere odak dışındayken de animasyon sürer (varsayılan: durur)
    setBackground(on) { st.background = !!on; if (st.background) invalidate(); else if (!focused) stopLoop(); },
    isBackground() { return Boolean(st.background); },
    // Sahne görünmüyorsa (ör. not çalışma alanı üstünü kapattı) döngü tamamen durur
    setActive(on) {
      st.active = !!on;
      if (st.active) invalidate(); else stopLoop();
    },
    isActive() { return st.active; },
    // 30 fps sınırı; göz kırpma ve duman animasyonu kapalı; boşta talep üzerine çizim
    setLowPower(on) { st.lowPower = !!on; invalidate(); },
    isLowPower() { return st.lowPower; },
    // Canlı veri: kamera, odak ve duraklatma korunur; yıldız/çizgi/etiket tamponları yeniden kurulur
    setData(newData) {
      const focusKey = st.focusKey;
      const selId = st.selPage >= 0 ? pageAt[st.selPage]?.id : null;
      if (st.hover >= 0) setHover(-1);
      buildData(newData);
      st.selPage = selId != null && layout.pageInfo.has(selId) ? layout.pageInfo.get(selId).index : -1;
      // Kasa değişince yerleşim kayar (grup büyüklükleri değişir); kamera seçili yıldızın
      // eski konumunda kalmasın, yeni konumunu izlesin.
      if (st.selPage >= 0) {
        const { target } = pageTarget(layout.pageInfo.get(selId), st.selIdea);
        if (st.tween) st.tween.to.target = target;
        else st.target.copy(target);
      }
      if (focusKey && groupByKey.has(focusKey)) {
        starUniforms.uFocus.value = groupByKey.get(focusKey).index;
        labels.setHidden(true);
      } else if (focusKey) {
        setFocus(null);
      }
      labelsDirty = true;
      invalidate();
    },
    resize,
    dispose() {
      disposed = true;
      stopLoop();
      ro?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      for (const ev of ['pointermove', 'pointerdown', 'wheel', 'keydown']) window.removeEventListener(ev, onAnyInput, { capture: true });
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
      for (const o of [starObjs.stars, starObjs.dust, starObjs.lines]) { o.geometry.dispose(); o.material.dispose(); }
      bh.dispose(); swarm.dispose(); backdrop.dispose(); comets.dispose();
      renderer.renderLists.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
      canvas.remove();
      labels.dispose();
    },
    // --- geliştirme/test kancaları ---
    get _objs() {
      return { scene, renderer, nebula: backdrop.nebula, far: backdrop.far, bh: bh.mesh, swarm: swarm.points,
        stars: starObjs.stars, dust: starObjs.dust, lines: starObjs.lines, comets: comets.group,
        state: st, loopRunning: () => raf !== 0, pr: () => pr };
    },
    _step(n = 1, dt = 1 / 60) { for (let i = 0; i < n; i++) tick(dt); },
    _setView(v) {
      st.tween = null;
      if (v.theta !== undefined) st.theta = v.theta;
      if (v.phi !== undefined) st.phi = v.phi;
      if (v.dist !== undefined) st.dist = st.distGoal = v.dist;
      if (v.target) st.target.set(v.target[0], v.target[1], v.target[2]);
      invalidate();
    },
  };
  // geliştirme: yalnız window.__gxDebug önceden tanımlıysa ölçüm araçları için api'yi bırakır
  if (typeof window !== 'undefined' && window.__gxDebug) window.__gxDebug.api = api;
  return api;
}

function byDepth(a, b) { return a.depth - b.depth; }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
