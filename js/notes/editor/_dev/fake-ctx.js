// Yalnız geliştirme: sözleşmedeki ctx'i bellek içi sahte kasayla sağlar. Uygulama kodu buna bağlı değildir.
import { parseFrontmatter } from '../text.js';

export async function sha256(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const big = (() => {
  const out = ['# Büyük not', ''];
  for (let i = 1; i <= 10000; i++) {
    if (i % 500 === 0) out.push(`## Bölüm ${i / 500}`);
    else if (i % 7 === 0) out.push(`- [ ] görev ${i} [[Ana Sayfa]] #etiket${i % 13}`);
    else out.push(`Satır ${i}: **kalın** *italik* ==vurgu== \`kod\` ve biraz düz metin burada.`);
  }
  return out.join('\n') + '\n';
})();

const SVG = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60" rx="8" fill="#a368f2"/><text x="60" y="36" font-size="16" text-anchor="middle" fill="white">logo</text></svg>');

export const initialFiles = {
  'Ana Sayfa.md': `---
{"title":"Ana Sayfa","tags":["deneme","galaksi"],"aliases":["Giriş"],"yayın":true,"ilgili":"[[Gömülü]]"}
---
# Ana Sayfa

Bu bir **deneme** notu: *italik*, ==vurgu==, ~~çizik~~, \`satır içi kod\` ve #etiket/alt etiketi.
Bağlantılar: [[Gömülü]], [[klasör/Gömülü#Bölüm İki|ikinci bölüm]], [[Olmayan Not]], [[#Tablo]] ve [dış](https://example.com).
Takma ad: [[Şişli Notları]].

## Görevler
- [ ] birinci görev
- [x] ikinci görev
  - [ ] alt görev
1. [ ] numaralı görev

## Tablo
| Ad | Değer |
| --- | ---: |
| bir | 1 |
| iki | 2 |

## Kod
\`\`\`js
const x = "[[kod içi bağlantı değil]]"; // #etiket değil
\`\`\`

## Callout
> [!note] Bilgi başlığı
> Callout içeriği [[Gömülü]] ile.

> [!warning]- Katlanabilir uyarı
> Gizli içerik.

## Dipnot
Burada bir dipnot var[^1] ve bir tane daha[^iki].

[^1]: Birinci dipnot metni.
[^iki]: İkinci dipnot, **kalın**.

## Gömme
![[Gömülü]]

![[Gömülü#Bölüm İki]]

![[logo.png|80]]

## Güvenlik
<img src=x onerror="window.__xss=1">
[tıkla](javascript:window.__xss=2)
<a href="javascript:window.__xss=3">html bağlantı</a>
<script>window.__xss=4</script>
<iframe src="https://example.com"></iframe>
<span onclick="window.__xss=5">span</span>
`,
  'klasör/Gömülü.md': `---
title: Gömülü not
tags: [alt, deneme]
aliases:
  - Embed
---
# Gömülü

Giriş paragrafı.

## Bölüm Bir
Bir içeriği.

## Bölüm İki
İkinci bölüm içeriği, [[Ana Sayfa]] bağlantısıyla.

![[Ana Sayfa]]
`,
  'Döngü A.md': '# A\n\n![[Döngü B]]\n',
  'Döngü B.md': '# B\n\n![[Döngü A]]\n',
  'Şişli Notları.md': '---\n{"aliases":["İstanbul semti"]}\n---\n# Şişli\nmetin\n',
  'crlf.md': '# CRLF dosyası\r\n\r\nsatır bir\r\nsatır iki\r\n',
  'bom.md': '﻿# BOM dosyası\nmetin\n',
  'sonsuz-satirsiz.md': 'sonunda satır sonu yok',
  'büyük.md': big,
  'receipts/salt.md': '# Salt okunur\n\nBu dosya düzenlenemez.\n- [ ] kutu\n',
  'logo.png': '(ikili)',
};

export function createFakeVault(files = initialFiles) {
  const store = new Map();
  for (const [p, c] of Object.entries(files)) store.set(p, { content: c, mtime: Date.now() });
  const listeners = new Set();
  const isRO = (p) => /^receipts\//.test(p);
  const writes = [];
  const emit = (ev) => setTimeout(() => listeners.forEach((cb) => cb(ev)), 20);
  const vault = {
    store,
    writes,
    failNext: null,
    delay: 0,
    async read(path) {
      await tick(vault.delay);
      if (!/\.(md|txt|canvas|json|py|sh|css|js|csv|yml|yaml)$/i.test(path)) return { ok: false, code: 'invalid', message: 'metin dosyası değil' };
      const f = store.get(path);
      if (!f) return { ok: false, code: 'not-found', message: 'Dosya yok: ' + path };
      return { ok: true, content: f.content, sha256: await sha256(f.content), mtime: f.mtime, readOnly: isRO(path) };
    },
    async write(path, content, expected) {
      await tick(vault.delay);
      if (vault.failNext) {
        const code = vault.failNext;
        vault.failNext = null;
        return { ok: false, code, message: 'Sahte ' + code + ' hatası' };
      }
      if (isRO(path)) return { ok: false, code: 'read-only', message: 'salt okunur' };
      const f = store.get(path);
      if (expected === null) {
        if (f) return { ok: false, code: 'exists', message: 'var' };
      } else {
        if (!f) return { ok: false, code: 'not-found', message: 'yok' };
        const cur = await sha256(f.content);
        if (cur !== expected) return { ok: false, code: 'conflict', current: { content: f.content, sha256: cur, mtime: f.mtime } };
      }
      store.set(path, { content, mtime: Date.now() });
      writes.push({ path, content, time: Date.now() });
      emit({ type: f ? 'change' : 'add', path, own: true });
      return { ok: true, sha256: await sha256(content), mtime: Date.now() };
    },
    async create(path, content = '') {
      if (store.has(path)) return { ok: false, code: 'exists' };
      store.set(path, { content, mtime: Date.now() });
      writes.push({ path, content, time: Date.now(), create: true });
      emit({ type: 'add', path, own: true });
      return { ok: true, path, sha256: await sha256(content), mtime: Date.now() };
    },
    async fileUrl(path) {
      // gerçek KABUK: başarıda dizge, hatada { ok:false, … }
      if (path === 'logo.png' || path.endsWith('/logo.png')) return store.has('logo.png') ? SVG : { ok: false, code: 'not-found' };
      return { ok: false, code: 'not-found', message: 'yok' };
    },
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    // test yardımcıları (dışarıdan değişiklik)
    externalWrite(path, content) {
      store.set(path, { content, mtime: Date.now() });
      emit({ type: 'change', path, own: false });
    },
    externalDelete(path) {
      store.delete(path);
      emit({ type: 'unlink', path, own: false });
    },
  };
  return vault;
}

function tick(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function createFakeCtx(vault, log = () => {}) {
  const settingsCbs = new Set();
  const commands = new Map();
  const mdPaths = () => [...vault.store.keys()].filter((p) => p.endsWith('.md'));
  const base = (p) => p.split('/').pop().replace(/\.md$/i, '');
  const ctx = {
    vault,
    settings: { fontSize: 15, lineNumbers: true, foldGutter: true, readableLineLength: false, spellcheck: false, autosaveMs: 800 },
    onSettings(cb) {
      settingsCbs.add(cb);
      return () => settingsCbs.delete(cb);
    },
    setSettings(patch) {
      Object.assign(ctx.settings, patch);
      settingsCbs.forEach((cb) => cb(ctx.settings));
    },
    _settingsCbs: settingsCbs,
    notes() {
      return mdPaths().map((path) => {
        const fm = parseFrontmatter(vault.store.get(path).content.replace(/^﻿/, ''));
        const d = fm?.data ?? {};
        return { path, title: base(path), aliases: [].concat(d.aliases ?? []), tags: [].concat(d.tags ?? []), mtime: vault.store.get(path).mtime };
      });
    },
    resolveLink(target, from) {
      if (!target) return null;
      const t = target.replace(/\.md$/i, '').toLocaleLowerCase('tr');
      const all = [...vault.store.keys()];
      const exact = all.find((p) => p.replace(/\.md$/i, '').toLocaleLowerCase('tr') === t);
      if (exact) return exact;
      const byName = all.filter((p) => base(p).toLocaleLowerCase('tr') === t.split('/').pop() || p.split('/').pop().toLocaleLowerCase('tr') === t);
      return byName.length ? byName.sort((a, b) => a.length - b.length)[0] : null;
    },
    linkTextFor(path) {
      const b = base(path);
      const same = mdPaths().filter((p) => base(p) === b);
      return same.length > 1 ? path.replace(/\.md$/i, '') : b;
    },
    backlinks: () => [],
    tags() {
      const counts = new Map();
      for (const p of mdPaths()) {
        for (const m of vault.store.get(p).content.matchAll(/(?:^|\s)#([\p{L}\p{N}_\/-]+)/gu)) {
          if (/^\d+$/.test(m[1])) continue;
          counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
        }
      }
      return [...counts].map(([tag, count]) => ({ tag, count }));
    },
    openNote(target, opts) {
      log('openNote', target, JSON.stringify(opts ?? {}));
      ctx.openCalls.push({ target, opts });
    },
    openCalls: [],
    templates: () => [],
    registerCommand(cmd) {
      commands.set(cmd.id, cmd);
      return () => commands.delete(cmd.id);
    },
    commands,
  };
  return ctx;
}
