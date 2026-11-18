// Bir notun disk ile ilişkisi (DOM'dan ve CodeMirror'dan bağımsız; node --test ile sınanır).
// Kural: kirli metin hiçbir kod yolunda kullanıcı kararı olmadan atılmaz.
//   - leave(text): başka nota geçmeden önce kaydetmeyi dener; kaydedilemezse { ok:false } döner
//     ve hiçbir durum değişmez (görünüm belgeyi DEĞİŞTİRMEMELİ).
//   - discard(text): yalnız açık kullanıcı kararıyla; önce metni kurtarma anahtarına yazar.

import { decodeContent, encodeContent } from './text.js';

export const BACKUP_PREFIX = 'galaksi:kurtarma:';

/**
 * vault: sözleşmedeki ctx.vault (read, write, create).
 * storage: localStorage benzeri { setItem(key, value) } (son çare yedek).
 */
export function createDocSession({ vault, storage = null, now = () => Date.now() } = {}) {
  const s = {
    path: null,
    sha: null,
    format: { bom: false, eol: 'lf' },
    savedText: '',
    readOnly: false,
    deleted: false,
    conflict: null, // { content, sha256 } diskteki sürüm
    lastError: null, // { code, message }
  };
  let saving = null;

  const isDirty = (text) => text !== s.savedText;

  /** Diskten okur; durumu DEĞİŞTİRMEZ. */
  async function read(path) {
    try {
      return await vault.read(path);
    } catch (err) {
      return { ok: false, code: 'io', message: String(err?.message ?? err) };
    }
  }

  /** read() sonucunu bu oturuma yükler; iç metni döndürür. */
  function commit(path, res) {
    s.path = path;
    s.conflict = null;
    s.deleted = false;
    s.lastError = null;
    if (!res?.ok) {
      s.sha = null;
      s.savedText = '';
      s.readOnly = true;
      s.format = { bom: false, eol: 'lf' };
      s.lastError = { code: res?.code || 'io', message: res?.message || res?.code || 'bilinmeyen hata' };
      return '';
    }
    const dec = decodeContent(res.content);
    s.format = dec.format;
    s.sha = res.sha256 ?? null;
    s.savedText = dec.text;
    s.readOnly = !!res.readOnly;
    return dec.text;
  }

  /**
   * Kaydeder. opts.recreate: silinmiş dosyayı yeniden oluştur. opts.force: çakışmada diskteki
   * sürümün üzerine bilinçli yaz (KABUK'a snapshot:'force' gider).
   * Dönüş: { ok:true, wrote:boolean } | { ok:false, code, message? }
   */
  async function save(text, opts = {}) {
    while (saving) await saving;
    if (!s.path) return { ok: true, wrote: false };
    if (s.readOnly) return isDirty(text) ? { ok: false, code: 'read-only' } : { ok: true, wrote: false };
    if (s.deleted && !opts.recreate) return isDirty(text) ? { ok: false, code: 'deleted' } : { ok: true, wrote: false };
    if (s.conflict && !opts.force) return { ok: false, code: 'conflict' };
    if (!isDirty(text) && !s.deleted && !s.conflict) return { ok: true, wrote: false };
    const p = run(text, opts);
    saving = p;
    try {
      return await p;
    } finally {
      if (saving === p) saving = null;
    }
  }

  async function run(text, opts) {
    const writingPath = s.path;
    const expected = s.deleted ? null : opts.force && s.conflict ? s.conflict.sha256 : s.sha;
    const content = encodeContent(text, s.format);
    let res;
    try {
      res = opts.force && !s.deleted
        ? await vault.write(writingPath, content, expected, { snapshot: 'force' })
        : await vault.write(writingPath, content, expected);
    } catch (err) {
      res = { ok: false, code: 'io', message: String(err?.message ?? err) };
    }
    if (writingPath !== s.path) return res?.ok ? { ok: true, wrote: true } : { ok: false, code: res?.code || 'io' };
    if (res?.ok) {
      s.sha = res.sha256 ?? s.sha;
      s.savedText = text;
      s.deleted = false;
      s.conflict = null;
      s.lastError = null;
      return { ok: true, wrote: true };
    }
    const code = res?.code || 'io';
    if (code === 'conflict' || (code === 'exists' && expected === null)) {
      let current = res.current;
      if (!current) {
        const r = await read(writingPath);
        if (r?.ok) current = { content: r.content, sha256: r.sha256 };
      }
      s.conflict = current ?? { content: null, sha256: null };
      return { ok: false, code: 'conflict' };
    }
    if (code === 'not-found') {
      s.deleted = true;
      return { ok: false, code: 'deleted' };
    }
    if (code === 'read-only' || code === 'forbidden') {
      // Yazma reddi (izin vb.) belgeyi kalıcı salt okunur YAPMAZ: düzenlenebilir ve kirli kalır,
      // bir sonraki kayıt denemesi gerçekten yeniden yazar. Salt okunurluk yalnız read()'den gelir.
      s.lastError = { code: 'write-denied', message: res?.message || code };
      return { ok: false, code: 'write-denied', message: res?.message };
    }
    s.lastError = { code, message: res?.message || code };
    return { ok: false, code: 'io', message: res?.message || code };
  }

  /** Başka belgeye geçmeden / kapatmadan önce. ok:false ise çağıran belgeyi değiştirmemeli. */
  async function leave(text) {
    if (!isDirty(text)) return { ok: true, wrote: false };
    return save(text);
  }

  /**
   * Görünümün open() akışı: mevcut metinden ayrıl, yeni dosyayı oku ve yükle.
   * Dönüş: { ok:true, text, res } | { ok:false, code } (ok:false ise hiçbir şey değişmedi).
   */
  async function switchTo(path, currentText) {
    if (s.path && path !== s.path) {
      const left = await leave(currentText);
      if (!left.ok) return { ok: false, code: left.code, blocked: true };
    } else if (s.path && path === s.path && isDirty(currentText)) {
      return { ok: true, same: true, text: currentText }; // aynı dosya: kirli metni yeniden okumayla ezme
    }
    const res = await read(path);
    const text = commit(path, res);
    return { ok: !!res?.ok, text, res, code: res?.ok ? undefined : res?.code };
  }

  /** Metni kurtarma anahtarına yazar (son çare). Dönüş: anahtar ya da null. */
  function backup(text) {
    if (!s.path || !storage) return null;
    const key = BACKUP_PREFIX + s.path;
    try {
      storage.setItem(key, JSON.stringify({ time: now(), path: s.path, content: encodeContent(text, s.format) }));
      return key;
    } catch {
      return null;
    }
  }

  /**
   * Açık kullanıcı kararıyla kirli metni bırakır: önce yedekler, sonra temiz duruma geçer.
   * Diskteki sürüm varsa onu, yoksa son kaydedilmiş metni döndürür (görünüm bunu yükler).
   */
  async function discard(text) {
    const key = isDirty(text) ? backup(text) : null;
    if (isDirty(text) && !key && storage) return { ok: false, code: 'backup-failed' };
    let next = s.savedText;
    if (!s.deleted && s.path) {
      const r = await read(s.path);
      if (r?.ok) next = commit(s.path, r);
    }
    s.conflict = null;
    s.lastError = null;
    if (s.deleted) s.savedText = next;
    return { ok: true, text: next, backupKey: key };
  }

  /** Çakışmada "Diskteki sürümü yükle": diskteki metni döndürür. */
  function takeDisk() {
    if (!s.conflict || s.conflict.content == null) return null;
    const dec = decodeContent(s.conflict.content);
    s.format = dec.format;
    s.sha = s.conflict.sha256;
    s.savedText = dec.text;
    s.conflict = null;
    s.deleted = false;
    return dec.text;
  }

  /**
   * Dış değişiklik bildirimi (read sonucu). Dönüş: 'same' | 'mode' (yalnız salt okunurluk değişti) |
   * 'reload' (metin döner) | 'conflict'.
   */
  function external(res, text) {
    if (!res?.ok) return { kind: 'same' };
    if (res.sha256 === s.sha) {
      // içerik aynı; dosya izni değişmiş olabilir (ör. chmod) → kip güncellenir
      if (!!res.readOnly !== s.readOnly && !isDirty(text)) {
        s.readOnly = !!res.readOnly;
        return { kind: 'mode', readOnly: s.readOnly };
      }
      return { kind: 'same' };
    }
    s.deleted = false;
    if (!isDirty(text) && !s.conflict) {
      const dec = decodeContent(res.content);
      s.format = dec.format;
      s.sha = res.sha256;
      s.savedText = dec.text;
      s.readOnly = !!res.readOnly;
      return { kind: 'reload', text: dec.text };
    }
    s.conflict = { content: res.content, sha256: res.sha256 };
    return { kind: 'conflict' };
  }

  return {
    state: s,
    isDirty,
    read,
    commit,
    save,
    leave,
    switchTo,
    backup,
    discard,
    takeDisk,
    external,
    markDeleted() {
      s.deleted = true;
    },
    setPath(p) {
      s.path = p;
      s.deleted = false;
    },
    get saving() {
      return saving;
    },
  };
}
