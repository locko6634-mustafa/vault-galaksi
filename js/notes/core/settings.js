// Ayar deposu: `settings.get/set` üstünde varsayılanlar, değişiklik dinleyicileri ve gecikmeli yazma.
import { createEmitter, debounce } from './util.js';

export const DEFAULTS = {
  vaultPath: '',
  dailyFolder: 'daily',
  dailyFormat: 'YYYY-MM-DD',
  dailyTemplate: '',
  templatesFolder: '📋 Templates',
  newNoteFolder: '',
  fontSize: 15,
  lineNumbers: true,
  foldGutter: true,
  readableLineLength: false,
  spellcheck: false,
  autosaveMs: 1500,
  lowPower: false,
  defaultMode: 'source',
};

const strip = (obj) => {
  if (!obj || typeof obj !== 'object') return {};
  const { ok, code, message, ...rest } = obj;
  return ok === false ? {} : rest;
};

export async function createSettingsStore(bridge) {
  const ev = createEmitter();
  let raw = {};
  try {
    raw = strip(await bridge.settings.get());
  } catch (err) {
    console.warn('Ayarlar okunamadı:', err);
  }
  const values = { ...DEFAULTS, ...raw };
  let pending = {};

  const flush = debounce(async () => {
    const patch = pending;
    pending = {};
    if (!Object.keys(patch).length) return;
    try {
      const res = await bridge.settings.set(patch);
      if (res && res.ok === false) console.warn('Ayarlar kaydedilemedi:', res.message);
    } catch (err) {
      console.warn('Ayarlar kaydedilemedi:', err);
    }
  }, 400);

  return {
    /** Canlı nesne: ctx.settings */
    values,
    get: (k) => values[k],
    /** Yama uygular; `quiet` ise dinleyicilere bildirmez (oturum durumu gibi). */
    set(patch, { quiet = false } = {}) {
      Object.assign(values, patch);
      Object.assign(pending, patch);
      flush();
      if (!quiet) ev.emit('change', { ...values });
    },
    onChange: (cb) => ev.on('change', cb),
    flush: () => Promise.resolve(flush.flush()),
    destroy() {
      flush.flush();
      ev.clear();
    },
  };
}
