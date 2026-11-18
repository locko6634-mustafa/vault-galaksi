// Bellek içi kasa dizini: dosya ağacı, not bilgileri, bağlantı çözümleme, geri bağlantılar, etiketler.
// Kurulum parçalar halinde yapılır; değişikliklerde yalnız etkilenen dosya yeniden işlenir.
import { parseNote } from './parse.js';
import {
  basename, createBudget, createEmitter, dirname, globToRegExp, isMd, joinPath, noteName, stripMd, unwrap,
} from './util.js';

const READ_CONCURRENCY = 6;
const EVENT_DELAY = 60;

/**
 * @param {{ vault: object }} bridge
 */
export function createVaultIndex(bridge) {
  const { vault } = bridge;
  const events = createEmitter();
  /** @type {Map<string, {path:string,name:string,type:'dir'|'file',ext:string,size:number,mtime:number}>} */
  const entries = new Map();
  /** @type {Map<string, ReturnType<typeof parseNote> & { mtime:number }>} */
  const notes = new Map();
  const lowerPath = new Map(); // küçük harf yol (uzantılı) → yol
  const byName = new Map(); // küçük harf ad (md'siz/uzantılı) → Set<yol>
  let readOnlyRes = [];
  let info = { root: '', name: '', readOnlyGlobs: [] };
  let ready = false;
  let unsub = null;
  let resolveCache = new Map();
  const stats = { buildMs: 0, files: 0, notes: 0 };
  const roFiles = new Set(); // izin nedeniyle salt okunur (read → readOnly:true)

  const nameKey = (p) => (isMd(p) ? noteName(p) : basename(p)).toLowerCase();

  function addEntry(e) {
    entries.set(e.path, e);
    if (e.type !== 'file') return;
    lowerPath.set(e.path.toLowerCase(), e.path);
    const k = nameKey(e.path);
    if (!byName.has(k)) byName.set(k, new Set());
    byName.get(k).add(e.path);
  }

  function removeEntry(path) {
    const e = entries.get(path);
    if (!e) return;
    entries.delete(path);
    notes.delete(path);
    roFiles.delete(path);
    if (e.type !== 'file') return;
    lowerPath.delete(path.toLowerCase());
    const set = byName.get(nameKey(path));
    if (set) {
      set.delete(path);
      if (!set.size) byName.delete(nameKey(path));
    }
  }

  async function readNote(path) {
    try {
      const res = unwrap(await vault.read(path));
      if (res.readOnly) roFiles.add(path);
      else roFiles.delete(path);
      const parsed = parseNote(path, res.content || '');
      parsed.mtime = res.mtime || entries.get(path)?.mtime || 0;
      notes.set(path, parsed);
      return parsed;
    } catch (err) {
      if (err.code !== 'not-found') console.warn('Not okunamadı:', path, err.message);
      notes.delete(path);
      return null;
    }
  }

  /** Paralel ama bütçeli okuma: ana iş parçacığını uzun süre tutmaz. */
  async function readMany(paths) {
    const budget = createBudget(8);
    let i = 0;
    const worker = async () => {
      while (i < paths.length) {
        const p = paths[i];
        i += 1;
        await readNote(p);
        await budget();
      }
    };
    await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, paths.length) }, worker));
  }

  async function build() {
    const t0 = performance.now();
    try {
      info = { ...info, ...unwrap(await vault.info()) };
    } catch (err) {
      console.warn('Kasa bilgisi alınamadı:', err.message);
    }
    readOnlyRes = (info.readOnlyGlobs || []).map(globToRegExp);
    const tree = unwrap(await vault.tree());
    for (const e of tree.entries || []) addEntry(e);
    const mdPaths = [...entries.values()].filter((e) => e.type === 'file' && isMd(e.path)).map((e) => e.path);
    await readMany(mdPaths);
    ready = true;
    stats.buildMs = Math.round(performance.now() - t0);
    stats.files = entries.size;
    stats.notes = notes.size;
    unsub = vault.onChange((ev) => queue(ev));
    events.emit('ready', stats);
  }

  // --- Değişiklik akışı ------------------------------------------------------
  let queued = [];
  let timer = 0;
  function queue(ev) {
    if (!ev || typeof ev.path !== 'string') return;
    queued.push(ev);
    clearTimeout(timer);
    timer = setTimeout(flush, EVENT_DELAY);
  }

  async function flush() {
    const batch = queued;
    queued = [];
    if (!batch.length) return;
    const reread = new Set();
    let needTree = false;
    for (const ev of batch) {
      const known = entries.get(ev.path);
      if (ev.type === 'change' && known && known.type === 'file') {
        if (isMd(ev.path)) reread.add(ev.path);
      } else {
        needTree = true;
      }
    }
    const added = [];
    const removed = [];
    if (needTree) {
      let fresh;
      try {
        fresh = unwrap(await vault.tree()).entries || [];
      } catch (err) {
        console.warn('Ağaç yenilenemedi:', err.message);
        fresh = null;
      }
      if (fresh) {
        const seen = new Set();
        for (const e of fresh) {
          seen.add(e.path);
          const old = entries.get(e.path);
          if (!old) {
            addEntry(e);
            added.push(e);
            if (e.type === 'file' && isMd(e.path)) reread.add(e.path);
          } else {
            if (old.type === 'file' && old.mtime !== e.mtime && isMd(e.path)) reread.add(e.path);
            entries.set(e.path, e);
          }
        }
        for (const p of [...entries.keys()]) {
          if (!seen.has(p)) {
            removed.push(p);
            removeEntry(p);
            reread.delete(p);
          }
        }
      }
    }
    if (added.length || removed.length) resolveCache = new Map();
    const changed = [...reread];
    if (changed.length) await readMany(changed);
    for (const p of changed) {
      const n = notes.get(p);
      const e = entries.get(p);
      if (n && e) e.mtime = n.mtime || e.mtime;
    }
    events.emit('change', { added, removed, changed, events: batch });
  }

  // --- Bağlantı çözümleme (Obsidian kuralı) ----------------------------------
  function resolveLink(target, fromPath = '') {
    if (!target) return null;
    let t = String(target).trim().replace(/^\/+/, '');
    const hash = t.indexOf('#');
    if (hash !== -1) t = t.slice(0, hash);
    const pipe = t.indexOf('|');
    if (pipe !== -1) t = t.slice(0, pipe);
    t = t.trim();
    if (!t) return null;
    const key = `${t}\u0000${dirname(fromPath)}`;
    if (resolveCache.has(key)) return resolveCache.get(key);
    const result = resolveUncached(t, fromPath);
    resolveCache.set(key, result);
    return result;
  }

  function resolveUncached(t, fromPath) {
    const lower = t.toLowerCase();
    const hasExt = /\.[a-z0-9]{1,8}$/i.test(t) && !/\.md$/i.test(t) && lowerPath.has(lower);
    const candidates = hasExt ? [lower] : [`${lower}.md`, lower];
    // 1) Tam yol (kasa köküne göre)
    for (const c of candidates) if (lowerPath.has(c)) return lowerPath.get(c);
    // 2) Geçerli notun klasörüne göre (./ ve ../ dahil)
    const fromDir = dirname(fromPath);
    if (fromDir || t.startsWith('.')) {
      const parts = (fromDir ? fromDir.split('/') : []);
      for (const seg of t.split('/')) {
        if (seg === '..') parts.pop();
        else if (seg !== '.') parts.push(seg);
      }
      const rel = parts.join('/').toLowerCase();
      for (const c of hasExt ? [rel] : [`${rel}.md`, rel]) if (lowerPath.has(c)) return lowerPath.get(c);
    }
    // 3) Ad (ve yol soneki) ile en kısa benzersiz eşleşme
    const name = basename(t).replace(/\.md$/i, '').toLowerCase();
    const set = byName.get(hasExt ? basename(lower) : name) || byName.get(basename(lower));
    if (!set || !set.size) return null;
    let list = [...set];
    if (t.includes('/')) {
      const suffix = `/${lower.replace(/\.md$/i, '')}`;
      list = list.filter((p) => `/${stripMd(p).toLowerCase()}`.endsWith(suffix) || `/${p.toLowerCase()}`.endsWith(suffix));
      if (!list.length) return null;
    }
    if (list.length === 1) return list[0];
    const same = list.find((p) => dirname(p) === fromDir);
    if (same) return same;
    list.sort((a, b) => a.length - b.length || a.localeCompare(b));
    return list[0];
  }

  /** `[[…]]` içine yazılacak en kısa benzersiz ad. */
  function linkTextFor(path, fromPath = '') {
    const md = isMd(path);
    const base = md ? stripMd(path) : path;
    const set = byName.get(nameKey(path));
    if (!set || set.size <= 1) return md ? noteName(path) : basename(path);
    const parts = base.split('/');
    for (let n = 2; n <= parts.length; n += 1) {
      const suffix = parts.slice(-n).join('/');
      if (resolveLink(suffix, fromPath) === path) {
        const clash = [...set].filter((p) => (isMd(p) ? stripMd(p) : p).toLowerCase().endsWith(suffix.toLowerCase()));
        if (clash.length === 1) return suffix;
      }
    }
    return base;
  }

  function backlinks(path) {
    const out = [];
    for (const n of notes.values()) {
      if (n.path === path) continue;
      for (const l of n.links) {
        if (resolveLink(l.target, n.path) === path) out.push({ path: n.path, line: l.line, text: l.text });
      }
    }
    out.sort((a, b) => a.path.localeCompare(b.path, 'tr') || a.line - b.line);
    return out;
  }

  function outgoing(path) {
    const n = notes.get(path);
    if (!n) return [];
    const seen = new Map();
    for (const l of n.links) {
      const resolved = resolveLink(l.target, path);
      const key = resolved || `?${l.target.toLowerCase()}`;
      if (!seen.has(key)) seen.set(key, { target: l.target, path: resolved, line: l.line, count: 0 });
      seen.get(key).count += 1;
    }
    return [...seen.values()];
  }

  function tags() {
    const counts = new Map();
    for (const n of notes.values()) {
      for (const t of n.tags) {
        const k = t.toLocaleLowerCase('tr-TR');
        const cur = counts.get(k) || { tag: t, count: 0 };
        cur.count += 1;
        counts.set(k, cur);
      }
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'tr'));
  }

  function notesWithTag(tag) {
    const k = tag.toLocaleLowerCase('tr-TR');
    return [...notes.values()].filter((n) => n.tags.some((t) => {
      const tl = t.toLocaleLowerCase('tr-TR');
      return tl === k || tl.startsWith(`${k}/`);
    }));
  }

  const isReadOnly = (path) => roFiles.has(path) || readOnlyRes.some((re) => re.test(path));

  /** Klasörün içindeki salt okunur öğeler (silme/taşıma bunları da etkiler). */
  function readOnlyInside(dir) {
    const prefix = `${dir}/`;
    const out = [];
    for (const e of entries.values()) {
      if (!e.path.startsWith(prefix)) continue;
      if (e.type === 'dir' ? readOnlyRes.some((re) => re.test(`${e.path}/x.md`)) : isReadOnly(e.path)) out.push(e.path);
    }
    return out;
  }

  /** Bir klasörün doğrudan çocukları (sıralı: klasörler önce). */
  function children(dir) {
    const out = [];
    for (const e of entries.values()) if (dirname(e.path) === dir) out.push(e);
    out.sort(compareEntries);
    return out;
  }

  /** Verilen klasörde var olmayan bir ad üretir: "Adsız", "Adsız 1"… */
  function uniquePath(dir, stem, ext = '') {
    const suffix = ext ? `.${ext}` : '';
    let candidate = joinPath(dir, `${stem}${suffix}`);
    let n = 1;
    while (lowerPath.has(candidate.toLowerCase()) || entries.has(candidate)) {
      candidate = joinPath(dir, `${stem} ${n}${suffix}`);
      n += 1;
    }
    return candidate;
  }

  return {
    events,
    build,
    get ready() {
      return ready;
    },
    get info() {
      return info;
    },
    stats,
    entries,
    notes,
    children,
    readNote,
    exists: (p) => entries.has(p),
    isDir: (p) => entries.get(p)?.type === 'dir',
    findPath: (p) => lowerPath.get(String(p).toLowerCase()) || (entries.has(p) ? p : null),
    resolveLink,
    linkTextFor,
    backlinks,
    outgoing,
    tags,
    notesWithTag,
    isReadOnly,
    readOnlyInside,
    uniquePath,
    noteList() {
      return [...notes.values()].map((n) => ({ path: n.path, title: n.title, aliases: n.aliases, tags: n.tags, mtime: n.mtime }));
    },
    /** Değişikliği beklemeden hemen işler (kendi işlemlerimizden sonra arayüzü hızlandırır). */
    flushNow() {
      clearTimeout(timer);
      return flush();
    },
    /** Olay beklemeden yolu yeniden ağaçla eşitler. */
    refresh(path = '') {
      queue({ type: 'refresh', path });
      return this.flushNow();
    },
    destroy() {
      clearTimeout(timer);
      if (typeof unsub === 'function') unsub();
      events.clear();
    },
  };
}

export function compareEntries(a, b) {
  if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
  return a.name.localeCompare(b.name, 'tr', { sensitivity: 'base', numeric: true });
}
