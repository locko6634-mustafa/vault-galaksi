// electron/kasa.js birim testleri. Çalıştır: node --test electron/
// Gerçek kasaya dokunmaz: her çalıştırmada test-kasa/kabuk-birim/<rastgele>/ altında
// sentetik bir kasa kurar.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { createKasa } = require('./kasa.js');

const PROJECT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REAL_VAULT = path.join(os.homedir(), 'Masaüstü', 'Vault');
const BASE = path.join(PROJECT, 'test-kasa', 'kabuk-birim', crypto.randomBytes(4).toString('hex'));
const ROOT = path.join(BASE, 'kasa');
const RECOVERY = path.join(BASE, 'kurtarma');
const TRASHBIN = path.join(BASE, 'cop');
const OUTSIDE = path.join(BASE, 'disari');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

const files = {
  'notlar/giris.md': '# Giriş\n\nMerhaba [[ad]] ve [[ad|takma]] ile [[ad#Başlık]] ve ![[ad]].\nYol: [[klasor/ad]] · benzer: [[ad-2]] · [[ad-2|başka]] · [[adx]]\n',
  'klasor/ad.md': '# Ad\n\n## Başlık\nGövde\n',
  'klasor/ad-2.md': '# Ad 2\n',
  'adx.md': '# Adx\n',
  'diger/baglanti.md': 'Tam yol: [[klasor/ad.md]] ve [[klasor/ad-2]]\n',
  'receipts/r1.md': '---\n{"event_id":"r1"}\n---\nkayıt\n',
  'daily/v3/2026-11-18.md': 'günlük\n',
  'daily/normal.md': 'normal günlük\n',
  'knowledge/v3/outcomes.md': 'x\n',
  'AGENTS.md': 'ajanlar\n',
  'CLAUDE.md': 'claude\n',
  'beyin.py': 'print(1)\n',
  'kok.sh': 'echo\n',
  'Uyg.desktop': '[Desktop Entry]\n',
  'projects/alt.sh': 'echo alt\n',
  'ara.md': '# Arama\nİstanbul ılık bir gün. INDEX dosyası. ışık ve IŞIK.\nkapı Kapı\n',
  '.obsidian/app.json': '{}',
  'resim.png': 'PNG',
};

let kasa;
const trashed = [];

test.before(async () => {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(ROOT, rel);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, content);
  }
  await fsp.mkdir(OUTSIDE, { recursive: true });
  await fsp.writeFile(path.join(OUTSIDE, 'gizli.md'), 'dışarıdaki sır\n');
  await fsp.symlink(OUTSIDE, path.join(ROOT, 'dis-klasor'));
  await fsp.symlink(path.join(OUTSIDE, 'gizli.md'), path.join(ROOT, 'dis-dosya.md'));
  await fsp.mkdir(TRASHBIN, { recursive: true });
  kasa = createKasa({
    root: ROOT,
    recoveryDir: RECOVERY,
    trash: async (abs) => {                       // sahte çöp kutusu: kasa dışına taşır
      trashed.push(abs);
      await fsp.rename(abs, path.join(TRASHBIN, `${trashed.length}-${path.basename(abs)}`));
    },
  });
});

test.after(async () => {
  kasa?.close();
  await fsp.rm(BASE, { recursive: true, force: true });
});

test('gerçek kasa yolu kullanılmıyor', () => {
  assert.ok(!ROOT.startsWith(REAL_VAULT));
  assert.ok(ROOT.includes(`${path.sep}test-kasa${path.sep}`));
});

test('yol güvenliği: okuma ve yazma reddedilir', async () => {
  const bad = ['../SOZLESME.md', 'notlar/../../x.md', '/etc/passwd', '.obsidian/app.json',
    'notlar/.gizli.md', 'a\0b.md', 'dis-klasor/gizli.md', 'dis-dosya.md', 'node_modules/x.md'];
  for (const p of bad) {
    const r = await kasa.read(p);
    assert.equal(r.ok, false, `okuma ${JSON.stringify(p)}`);
    assert.equal(r.code, 'forbidden', `okuma kodu ${JSON.stringify(p)}: ${r.code}`);
    const w = await kasa.write(p, 'x', null);
    assert.equal(w.code, 'forbidden', `yazma ${JSON.stringify(p)}: ${w.code}`);
  }
  // symlink üzerinden yeni dosya oluşturma da reddedilir; dışarısı değişmez
  const c = await kasa.create('dis-klasor/yeni.md', 'x');
  assert.equal(c.code, 'forbidden');
  assert.equal(fs.existsSync(path.join(OUTSIDE, 'yeni.md')), false);
  assert.equal(await fsp.readFile(path.join(OUTSIDE, 'gizli.md'), 'utf8'), 'dışarıdaki sır\n');
  const rn = await kasa.rename('adx.md', 'dis-klasor/adx.md');
  assert.equal(rn.code, 'forbidden');
  const t = await kasa.trash('dis-dosya.md');
  assert.equal(t.code, 'forbidden');
  assert.equal((await kasa.read('')).code, 'invalid');
});

test('salt okunur globlar: yazma, yeniden adlandırma, silme reddi', async () => {
  const ro = ['receipts/r1.md', 'daily/v3/2026-11-18.md', 'knowledge/v3/outcomes.md', 'AGENTS.md',
    'CLAUDE.md', 'beyin.py', 'kok.sh', 'Uyg.desktop'];
  for (const p of ro) {
    const before = await fsp.readFile(path.join(ROOT, p));
    const r = await kasa.read(p);
    assert.equal(r.ok, true, p);
    assert.equal(r.readOnly, true, p);
    assert.equal((await kasa.write(p, 'değişti', r.sha256)).code, 'read-only', `yazma ${p}`);
    assert.equal((await kasa.rename(p, 'tasindi/' + path.basename(p))).code, 'read-only', `ad ${p}`);
    assert.equal((await kasa.trash(p)).code, 'read-only', `sil ${p}`);
    assert.deepEqual(await fsp.readFile(path.join(ROOT, p)), before);
  }
  assert.equal((await kasa.create('receipts/yeni.md', 'x')).code, 'read-only');
  assert.equal((await kasa.mkdir('daily/v3/alt')).code, 'read-only');
  assert.equal((await kasa.rename('adx.md', 'receipts/adx.md')).code, 'read-only');
  assert.equal((await kasa.trash('daily')).code, 'read-only');       // içinde daily/v3 var
  assert.equal((await kasa.trash('receipts')).code, 'read-only');
  assert.equal((await kasa.rename('knowledge', 'bilgi')).code, 'read-only');
  assert.equal(trashed.length, 0);
  // kök dışındaki *.sh salt okunur değil
  const alt = await kasa.read('projects/alt.sh');
  assert.equal(alt.readOnly, false);
  const w = await kasa.write('projects/alt.sh', 'echo yeni\n', alt.sha256);
  assert.equal(w.ok, true);
});

test('oluşturma ve var olan dosyada exists', async () => {
  const c = await kasa.create('yeni/derin/klasor/not.md', '# Yeni\n');
  assert.equal(c.ok, true);
  assert.equal(c.path, 'yeni/derin/klasor/not.md');
  assert.equal(c.sha256, sha(Buffer.from('# Yeni\n')));
  assert.equal(await fsp.readFile(path.join(ROOT, 'yeni/derin/klasor/not.md'), 'utf8'), '# Yeni\n');
  assert.equal((await kasa.create('yeni/derin/klasor/not.md', 'başka')).code, 'exists');
  assert.equal((await kasa.write('adx.md', 'x', null)).code, 'exists');
  assert.equal(await fsp.readFile(path.join(ROOT, 'adx.md'), 'utf8'), '# Adx\n');
  const m = await kasa.mkdir('bos-klasor');
  assert.equal(m.ok, true);
  assert.equal((await kasa.mkdir('bos-klasor')).code, 'exists');
  const e = await kasa.create('bos.md');
  assert.equal(e.ok, true);
  assert.equal(await fsp.readFile(path.join(ROOT, 'bos.md'), 'utf8'), '');
});

test('doğru sha ile yazma: bayt eşitliği, CRLF, BOM, Türkçe/emoji yol', async () => {
  const rel = '🔮 Çalışma/Şükrü ığdır 📝.md';
  const first = '﻿# Başlık\r\nsatır 1\r\nsatır 2 — ü ö ç ş ğ ı İ 😀\r\n';
  const c = await kasa.create(rel, first);
  assert.equal(c.ok, true);
  const disk1 = await fsp.readFile(path.join(ROOT, rel));
  assert.deepEqual(disk1, Buffer.from(first, 'utf8'));
  assert.equal(disk1[0], 0xef);   // BOM korunur
  const r = await kasa.read(rel);
  assert.equal(r.content, first);
  assert.equal(r.sha256, sha(disk1));
  const next = r.content.replace('satır 2', 'satır İKİ') + 'ek\r\n';
  const w = await kasa.write(rel, next, r.sha256);
  assert.equal(w.ok, true);
  const disk2 = await fsp.readFile(path.join(ROOT, rel));
  assert.deepEqual(disk2, Buffer.from(next, 'utf8'));
  assert.equal(w.sha256, sha(disk2));
  assert.ok(disk2.includes(Buffer.from('\r\n')));
  // geçici dosya kalmadı
  const left = (await fsp.readdir(path.join(ROOT, '🔮 Çalışma'))).filter((n) => n.endsWith('.tmp'));
  assert.deepEqual(left, []);
});

test('yanlış sha: conflict, disk değişmez', async () => {
  const rel = 'klasor/ad-2.md';
  const before = await fsp.readFile(path.join(ROOT, rel));
  const w = await kasa.write(rel, 'üzerine yaz', 'a'.repeat(64));
  assert.equal(w.ok, false);
  assert.equal(w.code, 'conflict');
  assert.equal(w.current.content, before.toString('utf8'));
  assert.equal(w.current.sha256, sha(before));
  assert.deepEqual(await fsp.readFile(path.join(ROOT, rel)), before);
  assert.equal((await kasa.write('yok.md', 'x', 'a'.repeat(64))).code, 'not-found');
});

test('kurtarma: yazmadan önce sürüm oluşur ve geri okunur', async () => {
  const rel = 'notlar/surum.md';
  await kasa.create(rel, 'ilk içerik\n');
  assert.deepEqual((await kasa.history(rel)).versions, []);
  const r = await kasa.read(rel);
  assert.equal((await kasa.write(rel, 'ikinci içerik\n', r.sha256)).ok, true);
  const h = await kasa.history(rel);
  assert.equal(h.ok, true);
  assert.equal(h.versions.length, 1);
  assert.equal(h.versions[0].size, Buffer.byteLength('ilk içerik\n'));
  const v = await kasa.readVersion(rel, h.versions[0].id);
  assert.equal(v.content, 'ilk içerik\n');
  assert.equal((await kasa.readVersion(rel, '../x')).code, 'invalid');
  assert.equal((await kasa.readVersion(rel, '1')).code, 'not-found');
});

test('yeniden adlandırma: wikilink biçimleri güncellenir, benzer adlar bozulmaz', async () => {
  const r = await kasa.rename('klasor/ad.md', 'klasor/yeni ad.md', { updateLinks: true });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.path, 'klasor/yeni ad.md');
  assert.deepEqual([...r.updatedFiles].sort(), ['diger/baglanti.md', 'notlar/giris.md']);
  assert.equal(fs.existsSync(path.join(ROOT, 'klasor/ad.md')), false);
  assert.equal(await fsp.readFile(path.join(ROOT, 'klasor/yeni ad.md'), 'utf8'), files['klasor/ad.md']);
  assert.equal(await fsp.readFile(path.join(ROOT, 'notlar/giris.md'), 'utf8'),
    '# Giriş\n\nMerhaba [[yeni ad]] ve [[yeni ad|takma]] ile [[yeni ad#Başlık]] ve ![[yeni ad]].\n' +
    'Yol: [[klasor/yeni ad]] · benzer: [[ad-2]] · [[ad-2|başka]] · [[adx]]\n');
  assert.equal(await fsp.readFile(path.join(ROOT, 'diger/baglanti.md'), 'utf8'),
    'Tam yol: [[klasor/yeni ad.md]] ve [[klasor/ad-2]]\n');
  // güncellenen dosyanın eski hâli kurtarmada
  const h = await kasa.history('notlar/giris.md');
  assert.ok(h.versions.length >= 1);
  assert.equal((await kasa.readVersion('notlar/giris.md', h.versions[0].id)).content, files['notlar/giris.md']);
  // hedef varsa exists
  assert.equal((await kasa.rename('adx.md', 'klasor/ad-2.md')).code, 'exists');
  assert.equal((await kasa.rename('yok.md', 'x.md')).code, 'not-found');
});

test('klasör yeniden adlandırma: yol biçimli bağlantılar güncellenir', async () => {
  const r = await kasa.rename('klasor', 'arsiv/yeni-klasor', { updateLinks: true });
  assert.equal(r.ok, true, r.message);
  assert.ok(fs.existsSync(path.join(ROOT, 'arsiv/yeni-klasor/yeni ad.md')));
  assert.ok(fs.existsSync(path.join(ROOT, 'arsiv/yeni-klasor/ad-2.md')));
  const g = await fsp.readFile(path.join(ROOT, 'notlar/giris.md'), 'utf8');
  assert.match(g, /Yol: \[\[arsiv\/yeni-klasor\/yeni ad\]\]/);
  assert.match(g, /Merhaba \[\[yeni ad\]\] ve \[\[yeni ad\|takma\]\]/);   // yalın ad aynı kalır
  assert.match(g, /benzer: \[\[ad-2\]\]/);
  assert.equal(await fsp.readFile(path.join(ROOT, 'diger/baglanti.md'), 'utf8'),
    'Tam yol: [[arsiv/yeni-klasor/yeni ad.md]] ve [[arsiv/yeni-klasor/ad-2]]\n');
  assert.equal((await kasa.rename('arsiv', 'arsiv/ic')).code, 'invalid');
});

test('arama: Türkçe büyük/küçük harf (İ/i, I/ı)', async () => {
  const find = async (q, o) => {
    const r = await kasa.search(q, o);
    assert.equal(r.ok, true, r.message);
    return r.results.find((x) => x.path === 'ara.md');
  };
  const a = await find('istanbul');
  assert.ok(a, 'istanbul → İstanbul');
  assert.equal(a.title, 'Arama');
  assert.deepEqual({ line: a.matches[0].line, col: a.matches[0].col, length: a.matches[0].length }, { line: 2, col: 1, length: 8 });
  assert.ok(await find('İSTANBUL'));
  assert.ok(await find('ILIK'), 'ILIK → ılık');
  assert.ok(await find('index'), 'index → INDEX');
  const k = await find('ışık');
  assert.equal(k.matches.length, 2, 'ışık ve IŞIK');
  const cs = await find('Kapı', { caseSensitive: true });
  assert.equal(cs.matches.length, 1);
  assert.equal(cs.matches[0].col, 6);
  assert.equal(await find('stanbu', { wholeWord: true }), undefined);
  const rx = await find('ı[sş]ık', { regex: true });
  assert.ok(rx);
  assert.equal((await kasa.search('(', { regex: true })).code, 'invalid');
  const lim = await kasa.search('a', { limit: 3 });
  assert.equal(lim.truncated, true);
  assert.equal(lim.results.reduce((n, x) => n + x.matches.length, 0), 3);
});

test('çöpe atma: enjekte edilen işlev, önce kurtarma sürümü', async () => {
  await kasa.create('silinecek.md', 'silinecek içerik\n');
  const t = await kasa.trash('silinecek.md');
  assert.equal(t.ok, true, t.message);
  assert.equal(trashed.at(-1), path.join(ROOT, 'silinecek.md'));
  assert.equal(fs.existsSync(path.join(ROOT, 'silinecek.md')), false);
  const h = await kasa.history('silinecek.md');
  assert.equal((await kasa.readVersion('silinecek.md', h.versions[0].id)).content, 'silinecek içerik\n');
  assert.equal((await kasa.trash('silinecek.md')).code, 'not-found');
  await kasa.create('cop-klasor/a.md', 'a\n');
  assert.equal((await kasa.trash('cop-klasor')).ok, true);
  assert.equal(fs.existsSync(path.join(ROOT, 'cop-klasor')), false);
});

test('ağaç, çoğaltma, fileUrl, medya yolu', async () => {
  const t = await kasa.tree();
  assert.equal(t.ok, true);
  const paths = t.entries.map((e) => e.path);
  assert.ok(paths.includes('notlar/giris.md'));
  assert.ok(!paths.some((p) => p.split('/').some((s) => s.startsWith('.'))), 'gizli yok');
  assert.ok(!paths.includes('dis-klasor') && !paths.includes('dis-dosya.md'), 'symlink yok');
  assert.deepEqual(paths, [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  const e = t.entries.find((x) => x.path === 'adx.md');
  assert.equal(e.type, 'file'); assert.equal(e.ext, 'md'); assert.equal(e.size, 6);
  const d = await kasa.duplicate('adx.md');
  assert.equal(d.path, 'adx 1.md');
  assert.equal((await kasa.duplicate('adx.md')).path, 'adx 2.md');
  assert.equal((await kasa.duplicate('receipts/r1.md')).code, 'read-only');
  assert.equal((await kasa.fileUrl('🔮 a/b c.png')).url, 'app://galaksi/kasa/%F0%9F%94%AE%20a/b%20c.png');
  assert.equal((await kasa.mediaPath('resim.png')).ok, true);
  assert.equal((await kasa.mediaPath('adx.md')).code, 'forbidden');
  assert.equal((await kasa.mediaPath('../x.png')).code, 'forbidden');
  const info = await kasa.info();
  assert.equal(info.root, ROOT);
  assert.ok(info.readOnlyGlobs.includes('receipts/**'));
});

test('izleme: dış ve kendi değişiklikleri, 150 ms toplama', async () => {
  await kasa.watch();
  const events = [];
  const off = kasa.onChange((ev) => events.push(ev));
  const waitFor = async (pred, ms = 3000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const hit = events.find(pred);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 50));
    }
    return null;
  };
  await fsp.writeFile(path.join(ROOT, 'notlar/dis-yazim.md'), 'dışarıdan\n');
  const add = await waitFor((e) => e.path === 'notlar/dis-yazim.md');
  assert.ok(add, 'dış ekleme olayı');
  assert.equal(add.type, 'add');
  assert.equal(add.own, false);
  const r = await kasa.read('adx.md');
  await kasa.write('adx.md', '# Adx değişti\n', r.sha256);
  const ch = await waitFor((e) => e.path === 'adx.md');
  assert.ok(ch, 'kendi yazma olayı');
  assert.equal(ch.type, 'change');
  assert.equal(ch.own, true);
  await fsp.unlink(path.join(ROOT, 'notlar/dis-yazim.md'));
  const un = await waitFor((e) => e.path === 'notlar/dis-yazim.md' && e.type === 'unlink');
  assert.ok(un, 'silme olayı');
  await kasa.rename('adx 2.md', 'adx-iki.md');
  const rn = await waitFor((e) => e.type === 'rename');
  assert.deepEqual({ ...rn }, { type: 'rename', path: 'adx-iki.md', from: 'adx 2.md', own: true });
  await fsp.writeFile(path.join(ROOT, '.obsidian/app.json'), '{"a":1}');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(events.some((e) => e.path.startsWith('.')), false, 'gizli olay yok');
  assert.equal(events.some((e) => e.path.endsWith('.tmp')), false, 'geçici dosya olayı yok');
  off();
});

// ---------------------------------------------------------------- QA tur 1 düzeltmeleri
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

test('QA#2a kurtarma: snapshot:"force" 5 dk içinde de üzerine yazılan içeriği saklar', async () => {
  const rel = 'qa/force.md';
  await kasa.create(rel, 'v0\n');
  let r = await kasa.read(rel);
  await kasa.write(rel, 'v1\n', r.sha256);                 // ilk yazma: v0 saklanır
  r = await kasa.read(rel);
  await kasa.write(rel, 'v2\n', r.sha256);                 // 5 dk içinde, kendi yazdığımız v1: normalde saklanmaz
  let h = await kasa.history(rel);
  assert.equal(h.versions.length, 1, 'normal otomatik kayıtta 5 dk aralığı kalır');
  r = await kasa.read(rel);
  const w = await kasa.write(rel, 'v3\n', r.sha256, { snapshot: 'force' });
  assert.equal(w.ok, true, w.message);
  h = await kasa.history(rel);
  const contents = await Promise.all(h.versions.map((v) => kasa.readVersion(rel, v.id).then((x) => x.content)));
  assert.ok(contents.includes('v2\n'), `force ile v2 saklanmalı: ${JSON.stringify(contents)}`);
});

test('QA#2b kurtarma: dış yazarın içeriği 5 dk içinde de her zaman saklanır', async () => {
  const rel = 'qa/dis-yazar.md';
  await kasa.create(rel, 'A\n');
  let r = await kasa.read(rel);
  await kasa.write(rel, 'B\n', r.sha256);                  // A saklanır, son kendi yazımız B
  await fsp.writeFile(path.join(ROOT, rel), 'DIS\n');      // dış yazar
  r = await kasa.read(rel);
  assert.equal(r.content, 'DIS\n');
  assert.equal((await kasa.write(rel, 'C\n', r.sha256)).ok, true);
  const h = await kasa.history(rel);
  const contents = await Promise.all(h.versions.map((v) => kasa.readVersion(rel, v.id).then((x) => x.content)));
  assert.ok(contents.includes('DIS\n'), `dış içerik saklanmalı: ${JSON.stringify(contents)}`);
});

test('QA#2c kurtarma: dosya başına 50 sürüm tutulur', async () => {
  let t = Date.parse('2026-11-01T00:00:00Z');
  const k2 = createKasa({ root: ROOT, recoveryDir: path.join(BASE, 'kurtarma-50'), trash: async () => {}, now: () => (t += 1000) });
  const rel = 'qa/elli.md';
  await k2.create(rel, 'x0\n');
  for (let i = 1; i <= 60; i++) {
    const r = await k2.read(rel);
    assert.equal((await k2.write(rel, `x${i}\n`, r.sha256, { snapshot: 'force' })).ok, true);
  }
  const h = await k2.history(rel);
  assert.equal(h.versions.length, 50);
  assert.equal((await k2.readVersion(rel, h.versions[0].id)).content, 'x59\n', 'en yeni sürüm başta');
  k2.close();
});

test('QA#3a yeniden adlandırma ön denetimi: yazılamayan bağlantılı dosya varsa hiçbir şey değişmez', async () => {
  await kasa.create('qa/hedef.md', '# Hedef\n');
  await kasa.create('qa/kilitli.md', 'bak [[hedef]]\n');
  await kasa.create('qa/acik.md', 'bak [[hedef]]\n');
  await fsp.chmod(path.join(ROOT, 'qa/kilitli.md'), 0o444);
  try {
    const r = await kasa.rename('qa/hedef.md', 'qa/hedef-yeni.md', { updateLinks: true });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'read-only');
    assert.deepEqual(r.blocked, ['qa/kilitli.md']);
    assert.ok(fs.existsSync(path.join(ROOT, 'qa/hedef.md')), 'kaynak yerinde');
    assert.equal(fs.existsSync(path.join(ROOT, 'qa/hedef-yeni.md')), false);
    assert.equal(await fsp.readFile(path.join(ROOT, 'qa/acik.md'), 'utf8'), 'bak [[hedef]]\n');
  } finally {
    await fsp.chmod(path.join(ROOT, 'qa/kilitli.md'), 0o644);
  }
});

test('QA#3b taşıma sonrası tek dosya hatası döngüyü durdurmaz, rename olayı yayılır', async () => {
  const k3 = createKasa({
    root: ROOT, recoveryDir: path.join(BASE, 'kurtarma-3b'), trash: async () => {},
    hooks: { beforeLinkWrite: (p) => { if (p === 'qa3/b.md') throw Object.assign(new Error('yapay hata'), { code: 'EIO' }); } },
  });
  await k3.create('qa3/n.md', '# N\n');
  await k3.create('qa3/a.md', '[[n]]\n');
  await k3.create('qa3/b.md', '[[n]]\n');
  await k3.create('qa3/c.md', '[[n]]\n');
  const evs = [];
  const off = k3.onChange((e) => evs.push(e));
  const r = await k3.rename('qa3/n.md', 'qa3/m.md', { updateLinks: true });
  off();
  assert.equal(r.ok, true, r.message);
  assert.equal(r.path, 'qa3/m.md');
  assert.deepEqual([...r.updatedFiles].sort(), ['qa3/a.md', 'qa3/c.md']);
  assert.deepEqual(r.failedFiles, [{ path: 'qa3/b.md', code: 'io' }]);
  assert.equal(await fsp.readFile(path.join(ROOT, 'qa3/c.md'), 'utf8'), '[[m]]\n');
  assert.equal(await fsp.readFile(path.join(ROOT, 'qa3/b.md'), 'utf8'), '[[n]]\n');
  assert.ok(evs.some((e) => e.type === 'rename' && e.path === 'qa3/m.md' && e.from === 'qa3/n.md'));
  k3.close();
});

test('QA#4 bağlantı güncelleme: kod bloğuna/satır içi koda dokunmaz, tablo kaçışını korur', async () => {
  await kasa.create('qa4/hedef.md', '# H\n');
  const src = [
    'Metin [[hedef]] burada.',
    '```md',
    'kod içinde [[hedef]] kalmalı',
    '```',
    '~~~',
    '[[hedef|kod]]',
    '~~~',
    'Satır içi `[[hedef]]` ve ``çift `[[hedef]]` ``, dışarıda ![[hedef]].',
    '| Sütun | Bağlantı |',
    '| --- | --- |',
    '| a | [[hedef\\|takma]] |',
    '| b | [[hedef#Başlık\\|takma]] |',
    '',
  ].join('\n');
  await kasa.create('qa4/kaynak.md', src);
  const r = await kasa.rename('qa4/hedef.md', 'qa4/yeni.md', { updateLinks: true });
  assert.equal(r.ok, true, r.message);
  const expected = src
    .replace('Metin [[hedef]]', 'Metin [[yeni]]')
    .replace('dışarıda ![[hedef]]', 'dışarıda ![[yeni]]')
    .replace('[[hedef\\|takma]]', '[[yeni\\|takma]]')
    .replace('[[hedef#Başlık\\|takma]]', '[[yeni#Başlık\\|takma]]');
  assert.equal(await fsp.readFile(path.join(ROOT, 'qa4/kaynak.md'), 'utf8'), expected);
});

test('QA#5 yeniden adlandırma/taşıma sonrası history yeni yolda eski sürümleri gösterir', async () => {
  await kasa.create('qa5/eski.md', 'ilk\n');
  const r = await kasa.read('qa5/eski.md');
  await kasa.write('qa5/eski.md', 'ikinci\n', r.sha256);
  assert.equal((await kasa.rename('qa5/eski.md', 'qa5/yeni.md')).ok, true);
  let h = await kasa.history('qa5/yeni.md');
  let contents = await Promise.all(h.versions.map((v) => kasa.readVersion('qa5/yeni.md', v.id).then((x) => x.content)));
  assert.ok(contents.includes('ilk\n'), `dosya: ${JSON.stringify(contents)}`);
  assert.equal((await kasa.rename('qa5', 'qa5-tasindi/ic')).ok, true);
  h = await kasa.history('qa5-tasindi/ic/yeni.md');
  contents = await Promise.all(h.versions.map((v) => kasa.readVersion('qa5-tasindi/ic/yeni.md', v.id).then((x) => x.content)));
  assert.ok(contents.includes('ilk\n') && contents.includes('ikinci\n'), `klasör: ${JSON.stringify(contents)}`);
});

test('QA#8 izin olarak yazmaya kapalı dosya/klasör: read-only, sessiz üzerine yazma yok', async () => {
  await kasa.create('qa8/kilitli.md', 'kilit\n');
  await kasa.create('qa8/klasor/ic.md', 'iç\n');
  const f = path.join(ROOT, 'qa8/kilitli.md');
  const d = path.join(ROOT, 'qa8/klasor');
  // Windows'ta klasöre chmod etkisizdir; klasörü gerçek ACL kilidiyle (dosya ekleme/silme yasağı) kapat.
  const win = process.platform === 'win32';
  const aclUser = win ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}` : null;
  await fsp.chmod(f, 0o444);
  if (win) execFileSync('icacls', [d, '/deny', `${aclUser}:(WD,AD,DC)`], { stdio: 'ignore' });
  else await fsp.chmod(d, 0o555);
  try {
    const r = await kasa.read('qa8/kilitli.md');
    assert.equal(r.readOnly, true);
    const w = await kasa.write('qa8/kilitli.md', 'ezildi\n', r.sha256);
    assert.equal(w.code, 'read-only');
    assert.equal(await fsp.readFile(f, 'utf8'), 'kilit\n');
    const r2 = await kasa.read('qa8/klasor/ic.md');
    // Açılışta tespit yalnız POSIX'te: Windows'ta fs.access(W_OK) klasör ACL'ini görmez; orada
    // red kayıt anında gelir (aşağıdaki write/create read-only döner, içerik ezilmez). Karar: Mustafa, 2026-11-27.
    if (!win) assert.equal(r2.readOnly, true, 'yazılamayan klasördeki dosya');
    assert.equal((await kasa.write('qa8/klasor/ic.md', 'x\n', r2.sha256)).code, 'read-only');
    assert.equal((await kasa.create('qa8/klasor/yeni.md', 'x')).code, 'read-only');
    assert.equal(await fsp.readFile(path.join(d, 'ic.md'), 'utf8'), 'iç\n');
  } finally {
    if (win) execFileSync('icacls', [d, '/remove:d', aclUser], { stdio: 'ignore' });
    else await fsp.chmod(d, 0o755);
    await fsp.chmod(f, 0o644);
  }
});
