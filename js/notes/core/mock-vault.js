// Tarayıcı geri dönüşü: `window.galaksi` yokken preload API'sini bellek içinde taklit eder.
// Kalıcı bir geliştirme/önizleme aracıdır; içerik `data/graph.json`'dan üretilir, diske yazılmaz.
// Ayarlar localStorage'da tutulur (yeniden açılışta korunması denenebilsin diye).
import { basename, dirname, extname, globToRegExp, noteName, stripMd } from './util.js';

const READ_ONLY = ['receipts/**', 'daily/v3/**', 'knowledge/v3/**', 'beyin.py', '*.sh', '*.desktop', 'AGENTS.md', 'CLAUDE.md'];
const SETTINGS_KEY = 'ikinci-beyin:ayarlar';
const TEXT_EXT = new Set(['md', 'txt', 'canvas', 'json', 'py', 'sh', 'js', 'css', 'html', 'yml', 'yaml', 'desktop']);

const ok = (extra = {}) => ({ ok: true, ...extra });
const fail = (code, message, extra = {}) => ({ ok: false, code, message, ...extra });

async function sha256(text) {
  if (globalThis.crypto?.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) | 0;
  return `x${(h >>> 0).toString(16)}`;
}

function samplePages() {
  return [
    { path: 'Başlangıç.md', title: 'Başlangıç', excerpt: 'Bu bellek içi örnek kasadır.', ideas: [{ title: 'Nasıl', excerpt: 'Notları sol ağaçtan aç.' }], group: 'kok' },
    { path: 'knowledge/concepts/örnek-kavram.md', title: 'Örnek kavram', excerpt: 'Kavram notu.', ideas: [{ title: 'Ayrıntı', excerpt: '…' }], group: 'kavram' },
  ];
}

function pageToMarkdown(page, neighbors) {
  const lines = ['---', `title: ${page.title || noteName(page.path)}`, `tags: [${page.group || 'kok'}]`];
  if (page.created) lines.push(`created: ${page.created}`);
  lines.push('---', `# ${page.title || noteName(page.path)}`, '');
  if (page.excerpt) lines.push(page.excerpt, '');
  if (neighbors.length) {
    lines.push(`İlgili: ${neighbors.slice(0, 6).map((n) => `[[${stripMd(n)}]]`).join(' · ')} #örnek`, '');
  }
  for (const idea of page.ideas || []) {
    lines.push(`## ${idea.title || 'Bölüm'}`, '', idea.excerpt || '', '');
  }
  return lines.join('\n');
}

/** @returns {Promise<{ vault, settings, graph, mock: true, simulateExternal, emitGraphUpdated }>} */
export async function createMockBridge() {
  const files = new Map(); // path → { content, mtime }
  const dirs = new Set();
  const history = new Map(); // path → [{ id, time, size, content }]
  const listeners = new Set();
  const graphListeners = new Set();
  const roRes = READ_ONLY.map(globToRegExp);
  const isReadOnly = (p) => roRes.some((re) => re.test(p));

  let pages = [];
  let links = [];
  try {
    const res = await fetch('data/graph.json', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      pages = Array.isArray(data.pages) ? data.pages : [];
      links = Array.isArray(data.links) ? data.links : [];
    }
  } catch {
    /* örnek kasaya düş */
  }
  if (!pages.length) pages = samplePages();

  const byId = new Map(pages.map((p) => [p.id || stripMd(p.path), p]));
  const nb = new Map();
  for (const l of links) {
    const a = byId.get(l.source);
    const b = byId.get(l.target);
    if (!a || !b) continue;
    if (!nb.has(a.path)) nb.set(a.path, []);
    nb.get(a.path).push(b.path);
  }
  const t0 = Date.now() - 86400000;
  for (const p of pages) {
    if (!p.path) continue;
    files.set(p.path, { content: pageToMarkdown(p, nb.get(p.path) || []), mtime: t0 });
  }
  files.set('📋 Templates/Günlük.md', { content: '# {{title}}\n\nTarih: {{date}} · {{time}}\n\n## Bugün\n- [ ] \n', mtime: t0 });
  files.set('📋 Templates/Toplantı.md', { content: '## Toplantı · {{date}}\n\n- Katılımcılar:\n- Kararlar:\n', mtime: t0 });
  files.set('Komuta-Merkezi.canvas', { content: '{"nodes":[],"edges":[]}', mtime: t0 });
  files.set('beyin.py', { content: 'print("salt okunur örnek")\n', mtime: t0 });
  for (const p of files.keys()) {
    let d = dirname(p);
    while (d) {
      dirs.add(d);
      d = dirname(d);
    }
  }

  const emit = (events) => {
    setTimeout(() => {
      for (const ev of events) for (const fn of [...listeners]) fn(ev);
    }, 150);
  };

  const exists = (p) => files.has(p) || dirs.has(p);
  const ensureDirs = (p) => {
    let d = dirname(p);
    const added = [];
    while (d && !dirs.has(d)) {
      dirs.add(d);
      added.push(d);
      d = dirname(d);
    }
    return added;
  };
  const valid = (p) => typeof p === 'string' && p && !p.startsWith('/') && !p.split('/').some((s) => !s || s === '..' || s.startsWith('.')) && !p.includes('\0');

  const snapshot = (p, force = false) => {
    const f = files.get(p);
    if (!f) return;
    const list = history.get(p) || [];
    const last = list[list.length - 1];
    if (!force && last && last.content === f.content) return;
    list.push({ id: String(Date.now()) + list.length, time: Date.now(), size: f.content.length, content: f.content });
    while (list.length > 20) list.shift();
    history.set(p, list);
  };

  const linkReplace = (oldPath, newPath) => {
    const updated = [];
    const oldNoExt = stripMd(oldPath);
    const oldName = noteName(oldPath);
    const newName = noteName(newPath);
    const newUnique = [...files.keys()].filter((k) => noteName(k).toLowerCase() === newName.toLowerCase()).length <= 1;
    const repl = newUnique ? newName : stripMd(newPath);
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(!?)\\[\\[(${esc(oldNoExt)}|${esc(oldName)})(\\.md)?([#|][^\\]]*)?\\]\\]`, 'gi');
    for (const [p, f] of files) {
      if (!p.endsWith('.md')) continue;
      const next = f.content.replace(re, (_m, bang, _t, _ext, rest) => `${bang}[[${repl}${rest || ''}]]`);
      if (next !== f.content) {
        snapshot(p);
        files.set(p, { content: next, mtime: Date.now() });
        updated.push(p);
      }
    }
    return updated;
  };

  const vault = {
    async info() {
      return ok({ root: '(bellek içi örnek kasa)', name: 'Örnek', readOnlyGlobs: READ_ONLY });
    },
    async tree() {
      const entries = [];
      for (const d of dirs) entries.push({ path: d, name: basename(d), type: 'dir', ext: '', size: 0, mtime: 0 });
      for (const [p, f] of files) entries.push({ path: p, name: basename(p), type: 'file', ext: extname(p), size: f.content.length, mtime: f.mtime });
      entries.sort((a, b) => a.path.localeCompare(b.path, 'tr'));
      return ok({ entries });
    },
    async read(p) {
      if (!valid(p)) return fail('forbidden', 'Geçersiz yol');
      const f = files.get(p);
      if (!f) return fail('not-found', 'Dosya yok');
      if (!TEXT_EXT.has(extname(p))) return fail('invalid', 'Metin dosyası değil');
      return ok({ content: f.content, sha256: await sha256(f.content), mtime: f.mtime, readOnly: isReadOnly(p) });
    },
    async write(p, content, expectedSha256, opts = {}) {
      if (!valid(p)) return fail('forbidden', 'Geçersiz yol');
      if (isReadOnly(p)) return fail('read-only', 'Salt okunur');
      const f = files.get(p);
      if (expectedSha256 === null && f) return fail('exists', 'Dosya var');
      if (!f && typeof expectedSha256 === 'string') return fail('not-found', 'Dosya yok');
      if (f && expectedSha256 !== undefined && expectedSha256 !== null && (await sha256(f.content)) !== expectedSha256) {
        return fail('conflict', 'Çakışma', { current: { content: f.content, sha256: await sha256(f.content), mtime: f.mtime } });
      }
      if (f) snapshot(p, opts.snapshot === 'force');
      const added = ensureDirs(p);
      const mtime = Date.now();
      files.set(p, { content: String(content), mtime });
      emit([...added.map((d) => ({ type: 'add', path: d, own: true })), { type: f ? 'change' : 'add', path: p, own: true }]);
      return ok({ sha256: await sha256(String(content)), mtime });
    },
    async create(p, content = '') {
      if (!valid(p)) return fail('invalid', 'Geçersiz yol');
      if (isReadOnly(p)) return fail('read-only', 'Salt okunur');
      if (exists(p)) return fail('exists', 'Var');
      const added = ensureDirs(p);
      const mtime = Date.now();
      files.set(p, { content: String(content), mtime });
      emit([...added.map((d) => ({ type: 'add', path: d, own: true })), { type: 'add', path: p, own: true }]);
      return ok({ path: p, sha256: await sha256(String(content)), mtime });
    },
    async mkdir(p) {
      if (!valid(p)) return fail('invalid', 'Geçersiz yol');
      if (isReadOnly(`${p}/x`)) return fail('read-only', 'Salt okunur');
      if (exists(p)) return fail('exists', 'Var');
      const added = ensureDirs(`${p}/x`);
      emit(added.map((d) => ({ type: 'add', path: d, own: true })));
      return ok({ path: p });
    },
    async rename(from, to, { updateLinks = false } = {}) {
      if (!valid(from) || !valid(to)) return fail('invalid', 'Geçersiz yol');
      if (!exists(from)) return fail('not-found', 'Yok');
      if (isReadOnly(from) || isReadOnly(to)) return fail('read-only', 'Salt okunur');
      if (exists(to) && from.toLowerCase() !== to.toLowerCase()) return fail('exists', 'Var');
      if (to.startsWith(`${from}/`)) return fail('invalid', 'Klasör kendi içine taşınamaz');
      const events = [];
      const moved = [];
      ensureDirs(to).forEach((d) => events.push({ type: 'add', path: d, own: true }));
      if (dirs.has(from)) {
        for (const d of [...dirs]) {
          if (d === from || d.startsWith(`${from}/`)) {
            dirs.delete(d);
            dirs.add(to + d.slice(from.length));
          }
        }
        for (const [p, f] of [...files]) {
          if (p.startsWith(`${from}/`)) {
            files.delete(p);
            files.set(to + p.slice(from.length), f);
            moved.push([p, to + p.slice(from.length)]);
          }
        }
      } else {
        snapshot(from);
        const f = files.get(from);
        files.delete(from);
        files.set(to, { ...f, mtime: Date.now() });
        moved.push([from, to]);
      }
      events.push({ type: 'rename', path: to, from, own: true });
      const updatedFiles = [];
      if (updateLinks) {
        for (const [a, b] of moved) if (a.endsWith('.md')) updatedFiles.push(...linkReplace(a, b));
        updatedFiles.forEach((p) => events.push({ type: 'change', path: p, own: true }));
      }
      emit(events);
      return ok({ path: to, updatedFiles: [...new Set(updatedFiles)] });
    },
    async duplicate(p) {
      const f = files.get(p);
      if (!f) return fail('not-found', 'Yok');
      const ext = extname(p);
      const base = ext ? p.slice(0, -(ext.length + 1)) : p;
      let n = 1;
      let target;
      do {
        target = `${base} ${n}${ext ? `.${ext}` : ''}`;
        n += 1;
      } while (exists(target));
      if (isReadOnly(target)) return fail('read-only', 'Salt okunur');
      files.set(target, { content: f.content, mtime: Date.now() });
      emit([{ type: 'add', path: target, own: true }]);
      return ok({ path: target });
    },
    async trash(p) {
      if (!exists(p)) return fail('not-found', 'Yok');
      if (isReadOnly(p)) return fail('read-only', 'Salt okunur');
      const events = [];
      if (dirs.has(p)) {
        for (const d of [...dirs]) if (d === p || d.startsWith(`${p}/`)) dirs.delete(d);
        for (const k of [...files.keys()]) if (k.startsWith(`${p}/`)) {
          snapshot(k);
          files.delete(k);
        }
      } else {
        snapshot(p);
        files.delete(p);
      }
      events.push({ type: 'unlink', path: p, own: true });
      emit(events);
      return ok();
    },
    async search(query, { caseSensitive = false, wholeWord = false, regex = false, limit = 200 } = {}) {
      if (!query) return ok({ results: [], truncated: false });
      let re;
      try {
        const src = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        re = new RegExp(wholeWord ? `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])` : src, `gu${caseSensitive ? '' : 'i'}`);
      } catch {
        return fail('invalid', 'Geçersiz düzenli ifade');
      }
      const results = [];
      let total = 0;
      let truncated = false;
      for (const [p, f] of [...files].sort((a, b) => a[0].localeCompare(b[0], 'tr'))) {
        if (!p.endsWith('.md')) continue;
        const matches = [];
        f.content.split('\n').forEach((line, i) => {
          re.lastIndex = 0;
          let m;
          while ((m = re.exec(line)) && matches.length < 50) {
            matches.push({ line: i + 1, col: m.index + 1, length: m[0].length || 1, text: line.slice(0, 300) });
            if (!m[0].length) re.lastIndex += 1;
          }
        });
        if (matches.length) {
          results.push({ path: p, title: noteName(p), matches });
          total += matches.length;
          if (total >= limit) {
            truncated = true;
            break;
          }
        }
      }
      return ok({ results, truncated });
    },
    async history(p) {
      return ok({ versions: (history.get(p) || []).map(({ id, time, size }) => ({ id, time, size })).reverse() });
    },
    async readVersion(p, id) {
      const v = (history.get(p) || []).find((x) => x.id === id);
      return v ? ok({ content: v.content }) : fail('not-found', 'Sürüm yok');
    },
    async showInFolder() {
      return ok();
    },
    fileUrl(p) {
      return `kasa/${p.split('/').map(encodeURIComponent).join('/')}`;
    },
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };

  const settings = {
    async get() {
      try {
        return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      } catch {
        return {};
      }
    },
    async set(patch) {
      let cur = {};
      try {
        cur = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      } catch {
        cur = {};
      }
      const next = { ...cur, ...patch };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        /* depolama kapalı */
      }
      return next;
    },
  };

  const graph = {
    onUpdated(cb) {
      graphListeners.add(cb);
      return () => graphListeners.delete(cb);
    },
  };

  return {
    mock: true,
    vault,
    settings,
    graph,
    /** Dış değişikliği taklit eder (test için): own:false olay yayar. */
    simulateExternal(p, content) {
      const existed = files.has(p);
      if (existed) snapshot(p);
      ensureDirs(p);
      files.set(p, { content, mtime: Date.now() });
      setTimeout(() => listeners.forEach((fn) => fn({ type: existed ? 'change' : 'add', path: p, own: false })), 150);
    },
    emitGraphUpdated() {
      graphListeners.forEach((fn) => fn());
    },
  };
}

/** Eşzamanlı tek örnek. */
let shared = null;
export function getMockBridge() {
  if (!shared) shared = createMockBridge();
  return shared;
}

