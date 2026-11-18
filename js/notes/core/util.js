// Çekirdek yardımcılar: olay yayıcı, ana iş parçacığını bırakma, yol işlemleri, Türkçe bulanık eşleme.
import { fold } from '../../ui/format.js';

export { fold };

/** Küçük olay yayıcı; on() aboneliği kaldıran işlev döndürür. */
export function createEmitter() {
  const map = new Map();
  return {
    on(type, fn) {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
      return () => map.get(type)?.delete(fn);
    },
    emit(type, payload) {
      for (const fn of [...(map.get(type) || [])]) {
        try {
          fn(payload);
        } catch (err) {
          console.error(err);
        }
      }
    },
    clear() {
      map.clear();
    },
  };
}

const channel = typeof MessageChannel === 'function' ? new MessageChannel() : null;
const waiting = [];
if (channel) {
  channel.port1.onmessage = () => {
    const fn = waiting.shift();
    if (fn) fn();
  };
}

/** Ana iş parçacığını kısa süreliğine bırakır (girdi olaylarına yol verir). */
export function yieldToMain() {
  if (globalThis.scheduler && typeof globalThis.scheduler.yield === 'function') return globalThis.scheduler.yield();
  if (!channel) return new Promise((r) => setTimeout(r, 0));
  return new Promise((resolve) => {
    waiting.push(resolve);
    channel.port2.postMessage(0);
  });
}

/** Zaman bütçeli döngü yardımcı: her `budget` ms'de bir ana iş parçacığını bırakır. */
export function createBudget(budget = 8) {
  let start = performance.now();
  return async () => {
    if (performance.now() - start < budget) return;
    await yieldToMain();
    start = performance.now();
  };
}

export const dirname = (p) => {
  const i = p.lastIndexOf('/');
  return i === -1 ? '' : p.slice(0, i);
};
export const basename = (p) => p.slice(p.lastIndexOf('/') + 1);
export const extname = (p) => {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i + 1).toLowerCase();
};
export const stripMd = (p) => p.replace(/\.md$/i, '');
export const noteName = (p) => stripMd(basename(p));
export const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);
export const isMd = (p) => /\.md$/i.test(p);
export const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif']);

/** Dosya adında izin verilmeyen karakterleri temizler. */
export function safeName(name) {
  return String(name || '')
    .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 120);
}

/** Basit glob: `**` her şey, `*` tek parça içinde. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i += 1;
        if (glob[i + 1] === '/') i += 1;
      } else {
        re += '[^/]*';
      }
    } else if (ch === '?') {
      re += '[^/]';
    } else {
      re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}$`);
}

/**
 * Türkçe duyarlı bulanık eşleme. Puan döndürür (yüksek = iyi) ya da -1.
 * Ardışık harf ve sözcük başı eşleşmesi ödüllendirilir.
 * @param {string} q katlanmış sorgu
 * @param {string} text katlanmış metin
 */
export function fuzzyScore(q, text) {
  if (!q) return 0;
  const direct = text.indexOf(q);
  if (direct !== -1) {
    const wordStart = direct === 0 || /[\s/_\-.]/.test(text[direct - 1]);
    return 1000 - direct + (wordStart ? 300 : 0) - text.length * 0.5;
  }
  let score = 0;
  let ti = 0;
  let run = 0;
  for (let qi = 0; qi < q.length; qi += 1) {
    const ch = q[qi];
    if (ch === ' ') {
      run = 0;
      continue;
    }
    const found = text.indexOf(ch, ti);
    if (found === -1) return -1;
    if (found === ti && qi > 0) {
      run += 1;
      score += 6 + run * 2;
    } else {
      run = 0;
      score += 1;
    }
    if (found === 0 || /[\s/_\-.]/.test(text[found - 1])) score += 8;
    ti = found + 1;
  }
  return score - text.length * 0.2;
}

/** Eşleşen karakter konumları (vurgu için). */
export function fuzzyPositions(q, text) {
  const out = [];
  const direct = text.indexOf(q);
  if (q && direct !== -1) {
    for (let i = 0; i < q.length; i += 1) out.push(direct + i);
    return out;
  }
  let ti = 0;
  for (const ch of q) {
    if (ch === ' ') continue;
    const found = text.indexOf(ch, ti);
    if (found === -1) return [];
    out.push(found);
    ti = found + 1;
  }
  return out;
}

/** Hata kodlu sonuçları açar: ok değilse Error fırlatır (err.code). */
export function unwrap(res) {
  if (res && res.ok === false) {
    const err = new Error(res.message || res.code || 'Bilinmeyen hata');
    err.code = res.code;
    err.result = res;
    throw err;
  }
  return res || {};
}

export const ERROR_TEXT = {
  conflict: 'Dosya bu arada değişti.',
  exists: 'Bu adda bir dosya ya da klasör zaten var.',
  'not-found': 'Dosya bulunamadı.',
  forbidden: 'Bu yola erişim yok.',
  'read-only': 'Bu dosya salt okunur.',
  invalid: 'Geçersiz ad ya da yol.',
  io: 'Disk işlemi başarısız oldu.',
};

export const errorText = (err) => ERROR_TEXT[err?.code] || err?.message || 'İşlem başarısız oldu.';

/** Tarih biçimi: YYYY, MM, DD, HH, mm, ss belirteçleri. */
export function formatDate(date, fmt = 'YYYY-MM-DD') {
  const pad = (n) => String(n).padStart(2, '0');
  return fmt.replace(/YYYY|MM|DD|HH|mm|ss/g, (t) => ({
    YYYY: String(date.getFullYear()),
    MM: pad(date.getMonth() + 1),
    DD: pad(date.getDate()),
    HH: pad(date.getHours()),
    mm: pad(date.getMinutes()),
    ss: pad(date.getSeconds()),
  })[t]);
}

/** Zamanlayıcıyı sıfırlayan gecikmeli çağrı; cancel() ve flush() içerir. */
export function debounce(fn, ms) {
  let t = 0;
  let lastArgs = null;
  const run = () => {
    t = 0;
    const args = lastArgs;
    lastArgs = null;
    return fn(...(args || []));
  };
  const d = (...args) => {
    lastArgs = args;
    clearTimeout(t);
    t = setTimeout(run, ms);
  };
  d.cancel = () => {
    clearTimeout(t);
    t = 0;
    lastArgs = null;
  };
  d.flush = () => {
    if (!t) return undefined;
    clearTimeout(t);
    return run();
  };
  return d;
}
