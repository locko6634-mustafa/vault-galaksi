// Deterministik yerleşim: sayfa id'sinden tohumlanan sözde rastgele.
// Galaksi diski XY düzleminde (normal +Z), kara delik orijinde.

export const GALAXY_R = 100;     // disk yarıçapı (dünya birimi)
export const INNER_R = 30;       // yıldızların başladığı iç yarıçap (sürünün dışı)

export function hashStr(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return h >>> 0;
}

export function rng(seed) {
  let a = (typeof seed === 'string' ? hashStr(seed) : seed) >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(r) {
  const u = Math.max(1e-6, r()), v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const GROUP_LABELS = {
  kernel: 'Kernel', kavram: 'Kavramlar', baglanti: 'Bağlantılar', bilgi: 'Bilgi',
  gorev: 'Görevler', proje: 'Projeler', gunluk: 'Günlük', kayit: 'Kayıtlar',
  firsat: 'Fırsatlar', kok: 'Kök',
};

// v2 şemasına normalize et (v1 gelirse en az biçimde uyarlar).
export function normalizeData(data) {
  data = data || {};
  let pages = Array.isArray(data.pages) ? data.pages : null;
  if (!pages && Array.isArray(data.nodes)) {
    pages = data.nodes.map((n) => ({
      id: n.id, title: n.title || n.id, group: n.group || n.cat || 'kok',
      degree: n.degree || 0,
      ideas: [{ title: n.title || n.id, excerpt: n.excerpt || '' }],
    }));
  }
  pages = (pages || []).filter((p) => p && p.id != null).map((p) => ({
    ...p,
    id: String(p.id),
    title: p.title || String(p.id),
    group: p.group || 'kok',
    ideas: Array.isArray(p.ideas) && p.ideas.length ? p.ideas : [{ title: p.title || String(p.id) }],
  }));
  const groupDefs = Array.isArray(data.groups) ? data.groups
    : Array.isArray(data.categories) ? data.categories : [];
  const counts = new Map();
  for (const p of pages) {
    const c = counts.get(p.group) || { pages: 0, ideas: 0 };
    c.pages++; c.ideas += p.ideas.length; counts.set(p.group, c);
  }
  const groups = [];
  const seen = new Set();
  for (const g of groupDefs) {
    if (!g || !counts.has(g.key) || seen.has(g.key)) continue;
    seen.add(g.key);
    const c = counts.get(g.key);
    groups.push({ key: g.key, label: g.label || GROUP_LABELS[g.key] || g.key,
      pages: c.pages, ideas: typeof g.ideas === 'number' ? g.ideas : c.ideas });
  }
  for (const [key, c] of counts) {
    if (seen.has(key)) continue;
    groups.push({ key, label: GROUP_LABELS[key] || key, pages: c.pages, ideas: c.ideas });
  }
  groups.sort((a, b) => b.ideas - a.ideas || (a.key < b.key ? -1 : 1));
  const ids = new Set(pages.map((p) => p.id));
  const links = (Array.isArray(data.links) ? data.links : [])
    .map((l) => ({ source: String(l.source?.id ?? l.source), target: String(l.target?.id ?? l.target) }))
    .filter((l) => l.source !== l.target && ids.has(l.source) && ids.has(l.target));
  return { pages, groups, links };
}

export function computeLayout(norm) {
  const { pages, groups, links } = norm;
  const R = GALAXY_R, r0 = INNER_R;
  const YS = 0.9;                         // dikey basıklık (hacim yine kalın kalır)
  const byGroup = new Map(groups.map((g) => [g.key, []]));
  for (const p of pages) byGroup.get(p.group)?.push(p);
  for (const list of byGroup.values()) list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // Grup merkezleri: Fibonacci küresi yönleri (büyük gruplar ekvatora yakın, ön/yanlara)
  const n = Math.max(1, groups.length);
  const dirs = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = n === 1 ? 0 : 1 - (i / (n - 1)) * 2;
    const rr = Math.sqrt(Math.max(0, 1 - y * y));
    const th = i * golden + 0.6;
    dirs.push([Math.cos(th) * rr, y, Math.sin(th) * rr]);
  }
  // ekvatora en yakın yönleri en büyük gruplara ver
  const dirOrder = dirs.map((d, i) => i).sort((a, b) => Math.abs(dirs[a][1]) - Math.abs(dirs[b][1]));
  const maxPages = Math.max(1, ...groups.map((g) => g.pages));
  const groupInfo = new Map();
  groups.forEach((g, gi) => {
    const d = dirs[dirOrder[gi]];
    const size = Math.sqrt(g.pages / maxPages);
    const dist = 52 + 14 * (1 - size);
    const sigma = 13 + 21 * size;
    groupInfo.set(g.key, { center: [d[0] * dist, d[1] * dist * YS, d[2] * dist], sigma });
  });

  const groupIndex = new Map(groups.map((g, i) => [g.key, i]));
  const pageInfo = new Map();
  const stars = [];    // {x,y,z, page, idea, group, size, bright, spike}
  const lines = [];    // [ax,ay,az,bx,by,bz, alpha, groupA, groupB, pageA, pageB]
  let pageIdx = 0;

  const clampShell = (c) => {
    // kara deliğin çevresini boş bırak, dış sınırı yumuşak tut
    let L = Math.hypot(c[0], c[1] / YS, c[2]);
    if (L < r0) { const k = (r0 + (r0 - L) * 0.3) / Math.max(L, 1e-3); c[0] *= k; c[1] *= k; c[2] *= k; L = r0; }
    if (L > R * 1.12) { const k = (R * 1.12) / L; c[0] *= k; c[1] *= k; c[2] *= k; }
    return c;
  };

  for (const g of groups) {
    const gi = groupInfo.get(g.key);
    const list = byGroup.get(g.key) || [];
    const placed = [];
    const gIdx = groupIndex.get(g.key);
    for (const p of list) {
      const r = rng('page:' + p.id);
      const nI = p.ideas.length;
      const rc = 1.2 + 1.5 * Math.sqrt(nI);
      // 3B: grup merkezinin çevresinde gauss bulut, mevcut sayfalardan uzak aday
      let best = null, bd = -Infinity;
      const tries = nI > 1 ? 5 : 2;
      for (let t = 0; t < tries; t++) {
        const c = clampShell([
          gi.center[0] + gauss(r) * gi.sigma,
          gi.center[1] + gauss(r) * gi.sigma,
          gi.center[2] + gauss(r) * gi.sigma,
        ]);
        let m = Infinity;
        for (const q of placed) m = Math.min(m, (q[0] - c[0]) ** 2 + (q[1] - c[1]) ** 2 + (q[2] - c[2]) ** 2 - q[3] - rc * rc);
        if (m > bd) { bd = m; best = c; }
      }
      const center = best;
      placed.push([center[0], center[1], center[2], rc * rc]);
      const pIdx = pageIdx++;
      const firstStar = stars.length;
      const deg = p.degree || 0;
      // fikirler: 3B rastgele yürüyüşle zincir/ağaç biçimli küçük takımyıldız
      const local = [[0, 0, 0]];
      const parent = [-1];
      const stepLen = 1.5 + 0.35 * Math.sqrt(nI);
      for (let i = 1; i < nI; i++) {
        const par = (i === 1 || r() < 0.68) ? i - 1 : Math.floor(r() * i);
        let bc = null, bs = -Infinity;
        for (let t = 0; t < 5; t++) {
          const u = r() * 2 - 1, a = r() * Math.PI * 2, sq = Math.sqrt(1 - u * u);
          const d = stepLen * (0.75 + 0.6 * r());
          const c = [local[par][0] + Math.cos(a) * sq * d, local[par][1] + u * d, local[par][2] + Math.sin(a) * sq * d];
          let m = Infinity;
          for (const q of local) m = Math.min(m, (q[0] - c[0]) ** 2 + (q[1] - c[1]) ** 2 + (q[2] - c[2]) ** 2);
          const score = m - 0.08 * (c[0] * c[0] + c[1] * c[1] + c[2] * c[2]);
          if (score > bs) { bs = score; bc = c; }
        }
        local.push(bc); parent.push(par);
      }
      const mean = [0, 0, 0];
      for (const q of local) { mean[0] += q[0]; mean[1] += q[1]; mean[2] += q[2]; }
      for (const q of local) { q[0] -= mean[0] / nI; q[1] -= mean[1] / nI; q[2] -= mean[2] / nI; }
      for (let i = 0; i < nI; i++) {
        const l = local[i];
        const anchor = i === 0;
        const bright = anchor
          ? (nI === 1 ? 0.5 + 0.3 * r() : Math.min(1, 0.78 + 0.05 * Math.sqrt(deg) + 0.1 * r()))
          : 0.42 + 0.4 * r();
        const spike = anchor && nI > 1 && (deg >= 6 || nI >= 6) && r() < 0.75;
        stars.push({
          x: center[0] + l[0], y: center[1] + l[1], z: center[2] + l[2],
          page: pIdx, idea: i, group: gIdx, bright, spike,
          size: anchor ? (spike ? 18 + Math.min(6, deg * 0.3) : (nI === 1 ? 6 : 8 + Math.min(3, deg * 0.15))) : 5 + 2.2 * r(),
        });
      }
      for (let i = 1; i < nI; i++) {
        const a = stars[firstStar + i], b = stars[firstStar + parent[i]];
        lines.push([a.x, a.y, a.z, b.x, b.y, b.z, 0.3, gIdx, gIdx, pIdx, pIdx]);
      }
      pageInfo.set(p.id, { index: pIdx, page: p, group: g.key, groupIndex: gIdx,
        center, radius: rc, firstStar, count: nI });
    }
  }

  for (const l of links) {
    const a = pageInfo.get(l.source), b = pageInfo.get(l.target);
    if (!a || !b) continue;
    const sa = stars[a.firstStar], sb = stars[b.firstStar];
    const same = a.groupIndex === b.groupIndex;
    const md = Math.max(a.page.degree || 1, b.page.degree || 1);
    const k = Math.min(1, Math.max(0.3, 3.2 / Math.sqrt(md)));
    lines.push([sa.x, sa.y, sa.z, sb.x, sb.y, sb.z, (same ? 0.085 : 0.05) * k,
      a.groupIndex, b.groupIndex, a.index, b.index]);
  }

  // Grup etiket konumu (sayfa merkezlerinin ortalaması) ve kapsamı
  const groupMeta = groups.map((g, i) => {
    const list = (byGroup.get(g.key) || []).map((p) => pageInfo.get(p.id));
    let cx = 0, cy = 0, cz = 0;
    for (const pi of list) { cx += pi.center[0]; cy += pi.center[1]; cz += pi.center[2]; }
    const k = Math.max(1, list.length);
    cx /= k; cy /= k; cz /= k;
    let ext = 0;
    for (const pi of list) ext = Math.max(ext, Math.hypot(pi.center[0] - cx, pi.center[1] - cy, pi.center[2] - cz) + pi.radius);
    return { ...g, index: i, centroid: [cx, cy, cz], extent: ext };
  });

  // Hacim tozu: elipsoit içinde soluk küçük noktalar, en yakın gruba atanır
  const dust = [];
  const dr = rng('galaxy-dust');
  const nDust = 2600;
  for (let i = 0; i < nDust; i++) {
    const u = dr() * 2 - 1, a = dr() * Math.PI * 2, sq = Math.sqrt(1 - u * u);
    const rad = 20 + (R * 1.15 - 20) * Math.cbrt(dr());
    const x = Math.cos(a) * sq * rad, y = u * rad * YS, z = Math.sin(a) * sq * rad;
    let gIdx = -1, gd = Infinity;
    for (const gm of groupMeta) {
      const d = (gm.centroid[0] - x) ** 2 + (gm.centroid[1] - y) ** 2 + (gm.centroid[2] - z) ** 2;
      if (d < gd) { gd = d; gIdx = gm.index; }
    }
    dust.push({ x, y, z, group: gIdx, bright: 0.18 + 0.5 * dr() * dr(), size: 2.6 + 2.2 * dr() });
  }

  return { stars, lines, pageInfo, groupMeta, dust };
}
