'use strict';
// ~/.config/ikinci-beyin/ayarlar.json — basit, atomik yazılan ayar deposu (Electron'dan bağımsız).
const fs = require('node:fs');
const path = require('node:path');

const MAX_BYTES = 256 * 1024;

function createSettings(file) {
  let cache = null;

  function load() {
    if (cache) return cache;
    try {
      const v = JSON.parse(fs.readFileSync(file, 'utf8'));
      cache = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch {
      cache = {};
    }
    return cache;
  }

  function get() {
    return { ok: true, ...structuredClone(load()) };
  }

  // Sığ birleştirme; değeri null olan anahtar silinir.
  function set(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return { ok: false, code: 'invalid', message: 'Yama bir nesne olmalı' };
    }
    const next = { ...load() };
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'ok' || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (v === null) delete next[k]; else next[k] = v;
    }
    let text;
    try { text = JSON.stringify(next, null, 2); } catch (err) { return { ok: false, code: 'invalid', message: err.message }; }
    if (Buffer.byteLength(text) > MAX_BYTES) return { ok: false, code: 'invalid', message: 'Ayarlar çok büyük' };
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, text);
      fs.renameSync(tmp, file);
    } catch (err) {
      return { ok: false, code: 'io', message: err.message };
    }
    cache = next;
    return get();
  }

  return { get, set, file };
}

module.exports = { createSettings };
