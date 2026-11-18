'use strict';
// Kasa dosya katmanı: Electron'dan bağımsız (birim testlenebilir).
// Tüm yollar kasa köküne göreli POSIX yoludur. Her işlem { ok:true, ... } ya da
// { ok:false, code, message } döner; asla fırlatmaz.

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const MAX_READ = 5 * 1024 * 1024;
const TEXT_EXT = new Set(['md', 'markdown', 'txt', 'canvas', 'json', 'py', 'sh', 'js', 'mjs', 'cjs', 'ts',
  'css', 'html', 'htm', 'xml', 'yml', 'yaml', 'toml', 'ini', 'csv', 'tsv', 'desktop', 'log', 'sql', 'svg', 'env.example']);
const MEDIA_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico',
  'mp3', 'wav', 'ogg', 'oga', 'm4a', 'flac', 'webm', 'mp4', 'pdf']);
const SEARCH_EXT = new Set(['md', 'txt']);
const READ_ONLY_GLOBS = ['receipts/**', 'daily/v3/**', 'knowledge/v3/**', 'beyin.py', '*.sh', '*.desktop',
  'AGENTS.md', 'CLAUDE.md'];
const SNAP_MIN_GAP = 5 * 60 * 1000;
const SNAP_KEEP = 50;
const SNAP_MAX_AGE = 30 * 24 * 3600 * 1000;
const OWN_TTL = 3000;
const BATCH_MS = 150;

class KasaError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const fail = (code, message) => { throw new KasaError(code, message); };

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const extOf = (p) => { const b = path.posix.basename(p); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i + 1).toLowerCase() : ''; };
const noMd = (p) => (p.toLowerCase().endsWith('.md') ? p.slice(0, -3) : p);

function globToRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') { re += '.*'; i++; }
    else if (c === '*') re += '[^/]*';
    else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

// Türkçe duyarsız katlama: uzunluğu korur (konumlar asıl metne denk düşer).
// İ/I/ı/i hepsi 'i' olur; böylece "İstanbul"/"istanbul" ve "ILIK"/"ılık" eşleşir.
function foldTr(s) {
  let out = '';
  for (const ch of s) {
    if (ch === 'İ' || ch === 'I' || ch === 'ı') out += 'i';
    else {
      const l = ch.toLowerCase();
      out += l.length === ch.length ? l : ch;
    }
  }
  return out;
}

function createKasa(opts) {
  const root = path.resolve(opts.root);
  const realRoot = fs.realpathSync(root);
  const recoveryDir = path.resolve(opts.recoveryDir);
  const trashImpl = opts.trash;                       // async (absPath) => void  (shell.trashItem)
  const hooks = opts.hooks || {};                     // yalnız testler için hata enjeksiyonu
  const lastWritten = new Map();                      // rel -> uygulamanın bu dosyaya en son yazdığı sha256
  const now = opts.now || (() => Date.now());
  const roRegex = READ_ONLY_GLOBS.map(globToRegex);
  const roPrefixes = READ_ONLY_GLOBS.filter((g) => g.endsWith('/**')).map((g) => g.slice(0, -3));
  const own = new Map();                              // rel -> son kendi işlem zamanı
  const quiet = new Map();                            // rel -> kendi 'rename' olayı yayıldı; ham olayları bastır
  const listeners = new Set();
  let watcher = null;
  let known = null;                                   // izlenen dosya kümesi (add/change ayrımı)
  let pending = new Map();
  let batchTimer = null;

  // ------------------------------------------------------------ yol güvenliği
  function clean(rel, { allowRoot = false } = {}) {
    if (typeof rel !== 'string') fail('invalid', 'Yol bir metin olmalı');
    if (rel.includes('\0')) fail('forbidden', 'Yolda NUL karakteri');
    if (rel.startsWith('/') || rel.startsWith('\\') || /^[a-zA-Z]:/.test(rel)) fail('forbidden', 'Mutlak yol');
    const raw = rel.replace(/\\/g, '/').split('/').filter((p) => p !== '' && p !== '.');
    if (raw.includes('..')) fail('forbidden', 'Üst klasöre çıkış (..)');
    if (raw.some((p) => p.startsWith('.'))) fail('forbidden', 'Gizli yol parçası');
    if (raw.includes('node_modules')) fail('forbidden', 'node_modules');
    if (!raw.length && !allowRoot) fail('invalid', 'Boş yol');
    return raw.join('/');
  }

  function inside(real) {
    return real === realRoot || real.startsWith(realRoot + path.sep);
  }

  // Var olan en derin ata (ya da kendisi) gerçek yolu kök içinde olmalı.
  async function resolve(rel, o) {
    const r = clean(rel, o);
    const abs = path.join(root, ...r.split('/'));
    let probe = abs;
    for (;;) {
      try {
        const real = await fsp.realpath(probe);
        if (!inside(real)) fail('forbidden', 'Kök dışına çıkan bağlantı');
        break;
      } catch (err) {
        if (err instanceof KasaError) throw err;
        if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') throw err;
        const up = path.dirname(probe);
        if (up === probe || !up.startsWith(root)) fail('forbidden', 'Kök dışı');
        probe = up;
      }
    }
    return { rel: r, abs };
  }

  const isReadOnly = (rel) => roRegex.some((re) => re.test(rel));

  async function assertWritable(rel, abs) {
    if (isReadOnly(rel)) fail('read-only', `Salt okunur: ${rel}`);
    // Klasör: altında salt okunur alan ya da dosya var mı?
    const st = await lstatOrNull(abs);
    if (st && st.isDirectory()) {
      if (!rel || roPrefixes.some((p) => p === rel || p.startsWith(rel + '/'))) {
        fail('read-only', `Salt okunur içerik barındırıyor: ${rel || '/'}`);
      }
      for (const f of await walk(abs, rel)) {
        if (f.type === 'file' && isReadOnly(f.path)) fail('read-only', `Salt okunur içerik: ${f.path}`);
      }
    }
  }

  async function lstatOrNull(abs) {
    try { return await fsp.lstat(abs); } catch { return null; }
  }

  const canWrite = (abs) => fsp.access(abs, fs.constants.W_OK).then(() => true, () => false);

  // Dosya sistemi izni: dosya (varsa) ve atomik yazma için klasörü (yoksa en yakın var olan ata) yazılabilir mi?
  async function fsWritable(abs) {
    const st = await lstatOrNull(abs);
    if (st && !(await canWrite(abs))) return false;
    let dir = path.dirname(abs);
    while (!(await lstatOrNull(dir))) {
      const up = path.dirname(dir);
      if (up === dir) return false;
      dir = up;
    }
    return canWrite(dir);
  }

  function errCode(err) {
    if (err instanceof KasaError) return err.code;
    if (err && (err.code === 'EACCES' || err.code === 'EPERM' || err.code === 'EROFS')) return 'read-only';
    if (err && err.code === 'ENOENT') return 'not-found';
    return 'io';
  }

  // ------------------------------------------------------------ dolaşma
  async function walk(absDir, relDir, out = []) {
    let list;
    try { list = await fsp.readdir(absDir, { withFileTypes: true }); } catch { return out; }
    for (const d of list) {
      if (d.name.startsWith('.') || d.name === 'node_modules' || d.isSymbolicLink()) continue;
      const rel = relDir ? `${relDir}/${d.name}` : d.name;
      const abs = path.join(absDir, d.name);
      if (d.isDirectory()) {
        out.push({ path: rel, type: 'dir', abs });
        await walk(abs, rel, out);
      } else if (d.isFile()) {
        out.push({ path: rel, type: 'file', abs });
      }
    }
    return out;
  }

  // ------------------------------------------------------------ yardımcı yazma
  function markOwn(rel) { own.set(rel, now()); }

  async function atomicWrite(abs, data, { exclusive = false } = {}) {
    const dir = path.dirname(abs);
    const tmp = path.join(dir, `.${path.basename(abs)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
    const fh = await fsp.open(tmp, 'wx', 0o644);
    try {
      await fh.writeFile(data);
      await fh.sync();
    } finally {
      await fh.close();
    }
    try {
      if (exclusive) {
        await fsp.link(tmp, abs);             // varsa EEXIST: üzerine yazmaz
        await fsp.unlink(tmp);
      } else {
        const st = await lstatOrNull(abs);
        if (st) await fsp.chmod(tmp, st.mode & 0o7777).catch(() => {});
        await fsp.rename(tmp, abs);
      }
    } catch (err) {
      await fsp.unlink(tmp).catch(() => {});
      if (err.code === 'EEXIST') fail('exists', 'Dosya zaten var');
      throw err;
    }
  }

  // ------------------------------------------------------------ kurtarma
  const snapDir = (rel) => path.join(recoveryDir, sha256(Buffer.from(rel)).slice(0, 24));

  async function listSnaps(rel) {
    let names = [];
    try { names = await fsp.readdir(snapDir(rel)); } catch { return []; }
    return names.filter((n) => /^\d+(-\d+)?\.md$/.test(n)).map((n) => n.slice(0, -3))
      .sort((a, b) => parseFloat(a.replace('-', '.')) - parseFloat(b.replace('-', '.')));
  }

  async function snapshot(rel, abs, { force = false } = {}) {
    let buf;
    try { buf = await fsp.readFile(abs); } catch { return null; }
    const dir = snapDir(rel);
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, 'yol.txt'), rel);
    const ids = await listSnaps(rel);
    const last = ids[ids.length - 1];
    if (last) {
      const lastTime = parseInt(last, 10);
      const lastBuf = await fsp.readFile(path.join(dir, `${last}.md`)).catch(() => null);
      if (lastBuf && lastBuf.equals(buf)) return last;                       // aynı içerik zaten saklı
      if (!force && now() - lastTime < SNAP_MIN_GAP) return null;           // 5 dk içinde tek sürüm
    }
    let id = String(now());
    for (let i = 1; ids.includes(id); i++) id = `${now()}-${i}`;
    await fsp.writeFile(path.join(dir, `${id}.md`), buf);
    // budama: 30 günden eski ve 20'den fazlası
    const all = [...ids, id];
    const cutoff = now() - SNAP_MAX_AGE;
    const drop = all.filter((x, i) => parseInt(x, 10) < cutoff || i < all.length - SNAP_KEEP);
    for (const x of drop) if (x !== id) await fsp.unlink(path.join(dir, `${x}.md`)).catch(() => {});
    return id;
  }

  // Yeniden adlandırma/taşıma: sürümler yeni yola taşınır (history(yeniYol) eskileri de gösterir).
  async function moveSnaps(oldRel, newRel) {
    const src = snapDir(oldRel);
    const names = await fsp.readdir(src).catch(() => null);
    if (!names) return;
    const dst = snapDir(newRel);
    await fsp.mkdir(dst, { recursive: true });
    const have = new Set(await fsp.readdir(dst).catch(() => []));
    for (const n of names) {
      if (!/^\d+(-\d+)?\.md$/.test(n)) continue;
      let target = n;
      for (let i = 1; have.has(target); i++) target = `${n.slice(0, -3).split('-')[0]}-${i}.md`;
      await fsp.rename(path.join(src, n), path.join(dst, target));
      have.add(target);
    }
    await fsp.writeFile(path.join(dst, 'yol.txt'), newRel);
    await fsp.rm(src, { recursive: true, force: true });
  }

  async function snapshotTree(rel, abs) {
    const st = await lstatOrNull(abs);
    if (!st) return;
    if (st.isFile()) { if (TEXT_EXT.has(extOf(rel))) await snapshot(rel, abs, { force: true }); return; }
    for (const f of await walk(abs, rel)) {
      if (f.type === 'file' && TEXT_EXT.has(extOf(f.path))) await snapshot(f.path, f.abs, { force: true });
    }
  }

  // ------------------------------------------------------------ bağlantı güncelleme
  const WIKI = /(!?)\[\[([^\]|#\n]+?)(#[^\]|\n]*)?(\|[^\]\n]*)?\]\]/g;

  // Fenced kod blokları (``` / ~~~) ve satır içi kod `…` dışındaki metne fn uygular.
  function mapOutsideCode(text, fn) {
    const parts = text.split(/(\r?\n)/);          // tek indisler satır sonları
    let fence = null;                               // { ch, len }
    let out = '';
    for (let i = 0; i < parts.length; i++) {
      const line = parts[i];
      if (i % 2 === 1) { out += line; continue; }
      const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (fence) {
        if (f && f[1][0] === fence.ch && f[1].length >= fence.len && /^ {0,3}(`+|~+)\s*$/.test(line)) fence = null;
        out += line;
        continue;
      }
      if (f) { fence = { ch: f[1][0], len: f[1].length }; out += line; continue; }
      out += mapOutsideInlineCode(line, fn);
    }
    return out;
  }

  function mapOutsideInlineCode(line, fn) {
    let out = '';
    let prose = '';
    let i = 0;
    while (i < line.length) {
      if (line[i] !== '`') { prose += line[i++]; continue; }
      let n = 0;
      while (line[i + n] === '`') n++;
      // aynı uzunlukta kapanış dizisini ara
      let j = i + n;
      let close = -1;
      while (j < line.length) {
        if (line[j] === '`') {
          let m = 0;
          while (line[j + m] === '`') m++;
          if (m === n) { close = j; break; }
          j += m;
        } else j++;
      }
      if (close === -1) { prose += line.slice(i, i + n); i += n; continue; }
      out += fn(prose) + line.slice(i, close + n);
      prose = '';
      i = close + n;
    }
    return out + fn(prose);
  }

  function makeLinkRewriter(allFiles, moves, fromPath) {
    // moves: Map(oldRel -> newRel). allFiles: önceki dosya listesi (rel).
    const byBase = new Map();
    for (const f of allFiles) {
      const key = path.posix.basename(noMd(f)).toLowerCase();
      if (!byBase.has(key)) byBase.set(key, []);
      byBase.get(key).push(f);
    }
    const after = new Set(allFiles.map((f) => moves.get(f) || f));
    const afterBase = new Map();
    for (const f of after) {
      const key = path.posix.basename(noMd(f)).toLowerCase();
      afterBase.set(key, (afterBase.get(key) || 0) + 1);
    }
    const lowerIndex = new Map(allFiles.map((f) => [f.toLowerCase(), f]));

    function resolveOld(target, from) {
      const t = target.trim().replace(/^\/+/, '');
      const tl = t.toLowerCase();
      // 1) tam yol (uzantılı ya da .md'siz)
      if (lowerIndex.has(tl)) return lowerIndex.get(tl);
      if (lowerIndex.has(tl + '.md')) return lowerIndex.get(tl + '.md');
      // 2) yol sonu eşleşmesi ya da yalın ad
      const base = path.posix.basename(noMd(tl));
      const cands = (byBase.get(base) || []).filter((f) => {
        const fl = f.toLowerCase();
        return fl === tl || noMd(fl) === tl || fl.endsWith('/' + tl) || noMd(fl).endsWith('/' + tl);
      });
      if (!cands.length) return null;
      if (cands.length === 1) return cands[0];
      const dir = path.posix.dirname(from);
      const same = cands.find((f) => path.posix.dirname(f) === dir);
      if (same) return same;
      return [...cands].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))[0];
    }

    function newText(oldRel, newRel, target) {
      const t = target.trim();
      const hadMd = t.toLowerCase().endsWith('.md');
      const isMd = newRel.toLowerCase().endsWith('.md');
      const newKey = isMd && !hadMd ? noMd(newRel) : newRel;
      const segs = t.replace(/^\/+/, '').split('/').length;
      const oldKey = isMd && !hadMd ? noMd(oldRel) : oldRel;
      if (segs >= oldKey.split('/').length) return newKey;                     // tam yol biçimi
      if (segs === 1) {
        const b = path.posix.basename(newKey);
        return afterBase.get(path.posix.basename(noMd(newRel)).toLowerCase()) === 1 ? b : newKey;
      }
      const tail = newKey.split('/').slice(-segs).join('/');
      const tailCount = [...after].filter((f) => {
        const k = isMd && !hadMd ? noMd(f) : f;
        return k === tail || k.endsWith('/' + tail);
      }).length;
      return tailCount === 1 ? tail : newKey;
    }

    let changed = false;
    const rewriteProse = (seg) => seg.replace(WIKI, (m, bang, target, hash = '', alias = '') => {
      // tablo içindeki kaçışlı ayraç: [[Hedef\|takma]] → hedef 'Hedef\' olarak yakalanır
      let esc = '';
      if (target.endsWith('\\')) { esc = '\\'; target = target.slice(0, -1); }
      const oldRel = resolveOld(target, fromPath);
      if (!oldRel || !moves.has(oldRel)) return m;
      const nt = newText(oldRel, moves.get(oldRel), target);
      if (nt === target.trim()) return m;
      changed = true;
      return `${bang}[[${nt}${esc}${hash}${alias}]]`;
    });
    return (text) => {
      changed = false;
      const out = mapOutsideCode(text, rewriteProse);
      return changed ? out : null;
    };
  }

  // ------------------------------------------------------------ işlemler
  async function info() {
    return { root, name: path.basename(root), readOnlyGlobs: [...READ_ONLY_GLOBS] };
  }

  async function tree() {
    const items = await walk(root, '');
    const entries = [];
    for (const it of items) {
      const st = await fsp.stat(it.abs).catch(() => null);
      if (!st) continue;
      entries.push({
        path: it.path, name: path.posix.basename(it.path), type: it.type,
        ext: it.type === 'file' ? extOf(it.path) : '', size: it.type === 'file' ? st.size : 0,
        mtime: Math.round(st.mtimeMs),
      });
    }
    entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return { entries };
  }

  async function read(rel) {
    const p = await resolve(rel);
    const st = await lstatOrNull(p.abs);
    if (!st) fail('not-found', `Bulunamadı: ${p.rel}`);
    if (st.isSymbolicLink()) {
      const real = await fsp.realpath(p.abs).catch(() => null);
      if (!real || !inside(real)) fail('forbidden', 'Kök dışına çıkan bağlantı');
    }
    const s2 = await fsp.stat(p.abs);
    if (!s2.isFile()) fail('invalid', 'Dosya değil');
    if (!TEXT_EXT.has(extOf(p.rel))) fail('invalid', 'Metin dosyası değil');
    if (s2.size > MAX_READ) fail('invalid', 'Dosya 5 MB sınırından büyük');
    const buf = await fsp.readFile(p.abs);
    const readOnly = isReadOnly(p.rel) || !(await fsWritable(p.abs));
    return { content: buf.toString('utf8'), sha256: sha256(buf), mtime: Math.round(s2.mtimeMs), readOnly };
  }

  async function write(rel, content, expectedSha256, wopts = {}) {
    const forceSnap = !!wopts && wopts.snapshot === 'force';
    if (typeof content !== 'string') fail('invalid', 'İçerik metin olmalı');
    if (expectedSha256 !== null && typeof expectedSha256 !== 'string') fail('invalid', 'expectedSha256 metin ya da null olmalı');
    const p = await resolve(rel);
    if (!TEXT_EXT.has(extOf(p.rel))) fail('invalid', 'Metin dosyası değil');
    await assertWritable(p.rel, p.abs);
    if (!(await fsWritable(p.abs))) fail('read-only', `Dosya sistemi izni yazmaya kapalı: ${p.rel}`);
    const data = Buffer.from(content, 'utf8');
    if (expectedSha256 === null) {
      const parts = p.rel.split('/');
      for (let i = 1; i < parts.length; i++) markOwn(parts.slice(0, i).join('/'));   // açılacak ara klasörler
      await fsp.mkdir(path.dirname(p.abs), { recursive: true });
      markOwn(p.rel);
      await atomicWrite(p.abs, data, { exclusive: true });
    } else {
      const st = await lstatOrNull(p.abs);
      if (!st) fail('not-found', `Bulunamadı: ${p.rel}`);
      if (!st.isFile()) fail('invalid', 'Dosya değil');
      const cur = await fsp.readFile(p.abs);
      const curSha = sha256(cur);
      if (curSha !== expectedSha256) {
        throw Object.assign(new KasaError('conflict', 'Dosya diskte değişmiş'), {
          extra: { current: { content: cur.toString('utf8'), sha256: curSha, mtime: Math.round(st.mtimeMs) } },
        });
      }
      if (cur.equals(data)) return { sha256: curSha, mtime: Math.round(st.mtimeMs) };
      // Zorla sürüm: istenmişse ya da diskteki içerik uygulamanın son yazdığı değilse (dış yazar).
      const external = lastWritten.get(p.rel) !== curSha;
      await snapshot(p.rel, p.abs, { force: forceSnap || external });
      markOwn(p.rel);
      await atomicWrite(p.abs, data);
    }
    const sha = sha256(data);
    lastWritten.set(p.rel, sha);
    const st = await fsp.stat(p.abs);
    return { sha256: sha, mtime: Math.round(st.mtimeMs) };
  }

  async function create(rel, content = '') {
    if (content == null) content = '';
    const r = await write(rel, content, null);
    return { path: clean(rel), ...r };
  }

  async function mkdir(rel) {
    const p = await resolve(rel);
    await assertWritable(p.rel, p.abs);
    if (await lstatOrNull(p.abs)) fail('exists', 'Zaten var');
    if (!(await fsWritable(p.abs))) fail('read-only', `Dosya sistemi izni yazmaya kapalı: ${p.rel}`);
    markOwn(p.rel);
    await fsp.mkdir(p.abs, { recursive: true });
    return { path: p.rel };
  }

  async function rename(fromRel, toRel, { updateLinks = false } = {}) {
    const a = await resolve(fromRel);
    const b = await resolve(toRel);
    const st = await lstatOrNull(a.abs);
    if (!st || st.isSymbolicLink()) fail('not-found', `Bulunamadı: ${a.rel}`);
    if (a.rel === b.rel) return { path: b.rel, updatedFiles: [] };
    if (b.rel.toLowerCase().startsWith(a.rel.toLowerCase() + '/')) fail('invalid', 'Klasör kendi içine taşınamaz');
    await assertWritable(a.rel, a.abs);
    if (isReadOnly(b.rel)) fail('read-only', `Salt okunur hedef: ${b.rel}`);
    const target = await lstatOrNull(b.abs);
    // hedef var olmamalı (büyük/küçük harf duyarsız FS'de aynı dosya olması hariç)
    if (target && !(target.ino === st.ino && target.dev === st.dev)) fail('exists', 'Hedef zaten var');

    const before = (await walk(root, '')).filter((f) => f.type === 'file').map((f) => f.path);
    const moves = new Map();
    if (st.isDirectory()) {
      for (const f of before) if (f.startsWith(a.rel + '/')) moves.set(f, b.rel + f.slice(a.rel.length));
    } else {
      moves.set(a.rel, b.rel);
    }

    // Ön denetim (hiçbir şey değiştirmeden): taşıma ve güncellenecek her dosya yazılabilir mi?
    const blocked = [];
    if (!(await canWrite(path.dirname(a.abs))) || !(await fsWritable(b.abs))) blocked.push(a.rel);
    const plan = [];                 // [oldF, curAfterMove]
    const skippedFiles = [];         // salt okunur glob altındaki dosyalar: dokunulmaz
    if (updateLinks) {
      for (const oldF of before) {
        if (!oldF.toLowerCase().endsWith('.md')) continue;
        const abs = path.join(root, ...oldF.split('/'));
        let buf;
        try { buf = await fsp.readFile(abs); } catch { continue; }
        if (buf.length > MAX_READ) continue;
        const text = buf.toString('utf8');
        if (!text.includes('[[') || makeLinkRewriter(before, moves, oldF)(text) === null) continue;
        const cur = moves.get(oldF) || oldF;
        if (isReadOnly(oldF) || isReadOnly(cur)) { skippedFiles.push({ path: cur, code: 'read-only' }); continue; }
        if (!(await fsWritable(abs))) { blocked.push(oldF); continue; }
        plan.push([oldF, cur]);
      }
    }
    if (blocked.length) {
      throw Object.assign(new KasaError('read-only', `Yazılamayan dosya: ${blocked.join(', ')}`), { extra: { blocked } });
    }

    await snapshotTree(a.rel, a.abs);
    await fsp.mkdir(path.dirname(b.abs), { recursive: true });
    for (const x of [a.rel, b.rel, ...moves.keys(), ...moves.values()]) { markOwn(x); quiet.set(x, now()); }
    await fsp.rename(a.abs, b.abs);

    // Taşıma tamam: buradan sonra hata işlemi durdurmaz.
    for (const [o, n] of moves) {
      await moveSnaps(o, n).catch(() => {});
      if (lastWritten.has(o)) { lastWritten.set(n, lastWritten.get(o)); lastWritten.delete(o); }
    }
    if (known) {
      for (const [o, n] of moves) { known.delete(o); known.add(n); }
    }
    const updatedFiles = [];
    const failedFiles = [];
    for (const [oldF, cur] of plan) {
      try {
        const abs = path.join(root, ...cur.split('/'));
        const buf = await fsp.readFile(abs);
        const next = makeLinkRewriter(before, moves, oldF)(buf.toString('utf8'));
        if (next === null) continue;
        if (hooks.beforeLinkWrite) await hooks.beforeLinkWrite(cur);
        await snapshot(cur, abs, { force: true });
        markOwn(cur);
        const data = Buffer.from(next, 'utf8');
        await atomicWrite(abs, data);
        lastWritten.set(cur, sha256(data));
        updatedFiles.push(cur);
      } catch (err) {
        failedFiles.push({ path: cur, code: errCode(err) });
      }
    }
    emit({ type: 'rename', path: b.rel, from: a.rel, own: true });
    return { path: b.rel, updatedFiles, failedFiles, skippedFiles };
  }

  async function duplicate(rel) {
    const p = await resolve(rel);
    const st = await lstatOrNull(p.abs);
    if (!st || !(st.isFile() || st.isDirectory())) fail('not-found', `Bulunamadı: ${p.rel}`);
    const dir = path.posix.dirname(p.rel) === '.' ? '' : path.posix.dirname(p.rel);
    const ext = st.isFile() && extOf(p.rel) ? '.' + path.posix.basename(p.rel).split('.').pop() : '';
    const stem = path.posix.basename(p.rel, ext);
    let dest = null;
    for (let i = 1; i < 1000; i++) {
      const cand = `${dir ? dir + '/' : ''}${stem} ${i}${ext}`;
      if (!(await lstatOrNull(path.join(root, ...cand.split('/'))))) { dest = cand; break; }
    }
    if (!dest) fail('io', 'Uygun ad bulunamadı');
    if (isReadOnly(dest)) fail('read-only', `Salt okunur hedef: ${dest}`);
    const absDest = path.join(root, ...dest.split('/'));
    markOwn(dest);
    if (st.isFile()) await atomicWrite(absDest, await fsp.readFile(p.abs), { exclusive: true });
    else await fsp.cp(p.abs, absDest, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
    return { path: dest };
  }

  async function trash(rel) {
    const p = await resolve(rel);
    const st = await lstatOrNull(p.abs);
    if (!st) fail('not-found', `Bulunamadı: ${p.rel}`);
    await assertWritable(p.rel, p.abs);
    if (!(await canWrite(path.dirname(p.abs)))) fail('read-only', `Dosya sistemi izni yazmaya kapalı: ${p.rel}`);
    if (typeof trashImpl !== 'function') fail('io', 'Çöp kutusu kullanılamıyor');
    await snapshotTree(p.rel, p.abs);
    markOwn(p.rel);
    try {
      await trashImpl(p.abs);
    } catch (err) {
      fail('io', `Çöpe atılamadı: ${err.message}`);
    }
    if (await lstatOrNull(p.abs)) fail('io', 'Çöpe atma sonrası dosya hâlâ yerinde');
    return {};
  }

  async function search(query, o = {}) {
    const { caseSensitive = false, wholeWord = false, regex = false } = o || {};
    const limit = Math.max(1, Math.min(2000, Number(o?.limit) || 200));
    if (typeof query !== 'string' || !query.length) fail('invalid', 'Arama metni boş');
    let re = null;
    if (regex) {
      try { re = new RegExp(query, caseSensitive ? 'gu' : 'giu'); } catch (err) { fail('invalid', `Geçersiz düzenli ifade: ${err.message}`); }
    }
    const needle = caseSensitive ? query : foldTr(query);
    const wordChar = /[\p{L}\p{N}_]/u;
    const isWord = (s, i, len) => !(i > 0 && wordChar.test(s[i - 1])) && !(i + len < s.length && wordChar.test(s[i + len]));

    const files = (await walk(root, '')).filter((f) => f.type === 'file' && SEARCH_EXT.has(extOf(f.path)))
      .sort((x, y) => (x.path < y.path ? -1 : 1));
    const results = [];
    let total = 0;
    let truncated = false;
    let lastYield = Date.now();
    for (const f of files) {
      if (Date.now() - lastYield > 30) { await new Promise((r) => setImmediate(r)); lastYield = Date.now(); }
      const st = await fsp.stat(f.abs).catch(() => null);
      if (!st || st.size > MAX_READ) continue;
      const text = await fsp.readFile(f.abs, 'utf8').catch(() => null);
      if (text == null) continue;
      const lines = text.split(/\r?\n/);
      const matches = [];
      for (let ln = 0; ln < lines.length && !truncated; ln++) {
        const line = lines[ln];
        if (re) {
          re.lastIndex = 0;
          let m;
          while ((m = re.exec(line))) {
            if (m[0].length === 0) { re.lastIndex++; continue; }
            if (!wholeWord || isWord(line, m.index, m[0].length)) matches.push({ line: ln + 1, col: m.index + 1, length: m[0].length, text: line.slice(0, 500) });
            if (total + matches.length >= limit) { truncated = true; break; }
          }
        } else {
          const hay = caseSensitive ? line : foldTr(line);
          let i = hay.indexOf(needle);
          while (i !== -1) {
            if (!wholeWord || isWord(line, i, needle.length)) matches.push({ line: ln + 1, col: i + 1, length: needle.length, text: line.slice(0, 500) });
            if (total + matches.length >= limit) { truncated = true; break; }
            i = hay.indexOf(needle, i + Math.max(1, needle.length));
          }
        }
      }
      if (matches.length) {
        total += matches.length;
        const h1 = text.match(/^#\s+(.+)$/m);
        results.push({ path: f.path, title: h1 ? h1[1].trim() : path.posix.basename(noMd(f.path)), matches });
      }
      if (truncated) break;
    }
    return { results, truncated };
  }

  async function history(rel) {
    const r = clean(rel);
    const versions = [];
    for (const id of (await listSnaps(r)).reverse()) {
      const st = await fsp.stat(path.join(snapDir(r), `${id}.md`)).catch(() => null);
      if (st) versions.push({ id, time: new Date(parseInt(id, 10)).toISOString(), size: st.size });
    }
    return { versions };
  }

  async function readVersion(rel, id) {
    const r = clean(rel);
    if (typeof id !== 'string' || !/^\d+(-\d+)?$/.test(id)) fail('invalid', 'Geçersiz sürüm');
    try {
      return { content: await fsp.readFile(path.join(snapDir(r), `${id}.md`), 'utf8') };
    } catch {
      fail('not-found', 'Sürüm bulunamadı');
    }
  }

  function fileUrl(rel) {
    const r = clean(rel);
    return { url: 'app://galaksi/kasa/' + r.split('/').map(encodeURIComponent).join('/') };
  }

  // app://galaksi/kasa/... için: yalnız medya, aynı yol güvenliği
  async function mediaPath(rel) {
    const p = await resolve(rel);
    if (!MEDIA_EXT.has(extOf(p.rel))) fail('forbidden', 'Yalnız görsel/ses/pdf');
    const real = await fsp.realpath(p.abs).catch(() => null);
    if (!real) fail('not-found', 'Bulunamadı');
    if (!inside(real)) fail('forbidden', 'Kök dışı');
    const st = await fsp.stat(real);
    if (!st.isFile()) fail('not-found', 'Dosya değil');
    return { abs: real, ext: extOf(p.rel) };
  }

  async function absPath(rel) {
    const p = await resolve(rel, { allowRoot: true });
    return { abs: p.abs };
  }

  // ------------------------------------------------------------ izleme
  function emit(ev) {
    for (const cb of listeners) {
      try { cb(ev); } catch { /* dinleyici hatası izlemeyi durdurmasın */ }
    }
  }

  function isOwn(rel) {
    const t = own.get(rel);
    if (t === undefined) return false;
    if (now() - t > OWN_TTL) { own.delete(rel); return false; }
    return true;
  }

  async function flush() {
    batchTimer = null;
    const batch = pending;
    pending = new Map();
    for (const rel of batch.keys()) {
      const q = quiet.get(rel);
      if (q !== undefined && now() - q <= OWN_TTL) {
        const st0 = await lstatOrNull(path.join(root, ...rel.split('/')));
        if (st0) known?.add(rel); else known?.delete(rel);
        continue;
      }
      const abs = path.join(root, ...rel.split('/'));
      const st = await lstatOrNull(abs);
      let type;
      if (!st) {
        if (known && !known.has(rel) && ![...known].some((k) => k.startsWith(rel + '/'))) continue;
        type = 'unlink';
        if (known) for (const k of [...known]) if (k === rel || k.startsWith(rel + '/')) known.delete(k);
      } else if (st.isDirectory()) {
        if (known && known.has(rel)) continue;          // klasör içeriği değişti: dosya olayları zaten gelir
        type = 'add';
        known?.add(rel);
      } else {
        type = known && !known.has(rel) ? 'add' : 'change';
        known?.add(rel);
      }
      emit({ type, path: rel, own: isOwn(rel) });
    }
    for (const [k, t] of own) if (now() - t > OWN_TTL) own.delete(k);
    for (const [k, t] of quiet) if (now() - t > OWN_TTL) quiet.delete(k);
  }

  function onRaw(_event, filename) {
    if (!filename) return;
    const rel = String(filename).split(path.sep).join('/');
    const parts = rel.split('/');
    if (parts.some((p) => p.startsWith('.') || p === 'node_modules')) return;
    pending.set(rel, true);
    if (!batchTimer) batchTimer = setTimeout(flush, BATCH_MS);
  }

  async function watch() {
    if (watcher) return;
    known = new Set((await walk(root, '')).map((f) => f.path));
    watcher = fs.watch(root, { recursive: true, persistent: false }, onRaw);
    watcher.on('error', () => {});
  }

  function onChange(cb) {
    listeners.add(cb);
    return () => listeners.delete(cb);
  }

  function close() {
    if (watcher) watcher.close();
    watcher = null;
    if (batchTimer) clearTimeout(batchTimer);
    batchTimer = null;
    listeners.clear();
  }

  // Her genel işlem: hataları { ok:false } biçimine çevir.
  const wrap = (fn) => async (...args) => {
    try {
      const r = await fn(...args);
      return { ok: true, ...(r || {}) };
    } catch (err) {
      if (err instanceof KasaError) return { ok: false, code: err.code, message: err.message, ...(err.extra || {}) };
      const code = err && err.code === 'ENOENT' ? 'not-found' : err && err.code === 'EEXIST' ? 'exists' : 'io';
      return { ok: false, code, message: String(err && err.message || err) };
    }
  };

  return {
    root,
    info: wrap(info),
    tree: wrap(tree),
    read: wrap(read),
    write: wrap(write),
    create: wrap(create),
    mkdir: wrap(mkdir),
    rename: wrap(rename),
    duplicate: wrap(duplicate),
    trash: wrap(trash),
    search: wrap(search),
    history: wrap(history),
    readVersion: wrap(readVersion),
    fileUrl: wrap(async (rel) => fileUrl(rel)),
    mediaPath: wrap(mediaPath),
    absPath: wrap(absPath),
    isReadOnly,
    watch,
    onChange,
    close,
  };
}

module.exports = { createKasa, foldTr, READ_ONLY_GLOBS, MEDIA_EXT };
