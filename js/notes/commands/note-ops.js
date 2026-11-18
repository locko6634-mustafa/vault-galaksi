// Not işlemleri: günlük not, şablon ekleme, seçimi yeni nota çıkarma, notu başka nota birleştirme.
import { confirmDialog, promptDialog } from '../shell/dialogs.js';
import { openPicker } from './picker.js';
import {
  dirname, errorText, fold, formatDate, fuzzyScore, isMd, joinPath, noteName, safeName, stripMd, unwrap,
} from '../core/util.js';

/** Şablon değişkenleri: {{date}}, {{time}}, {{title}}, {{date:BİÇİM}}, {{time:BİÇİM}}, {{TODAY}} */
export function applyTemplate(text, { title = '', now = new Date(), dateFormat = 'YYYY-MM-DD' } = {}) {
  return String(text)
    .replace(/\{\{\s*date\s*:\s*([^}]+?)\s*\}\}/gi, (_m, f) => formatDate(now, f))
    .replace(/\{\{\s*time\s*:\s*([^}]+?)\s*\}\}/gi, (_m, f) => formatDate(now, f))
    .replace(/\{\{\s*date\s*\}\}/gi, formatDate(now, dateFormat))
    .replace(/\{\{\s*time\s*\}\}/gi, formatDate(now, 'HH:mm'))
    .replace(/\{\{\s*title\s*\}\}/gi, title)
    .replace(/\{\{\s*TODAY\s*\}\}/g, formatDate(now, 'YYYY-MM-DD'));
}

export function templatesOf(ws) {
  const folder = String(ws.settings.values.templatesFolder || '').replace(/^\/+|\/+$/g, '');
  const prefix = folder ? `${folder}/` : '';
  const out = [];
  for (const e of ws.index.entries.values()) {
    if (e.type === 'file' && isMd(e.path) && (!prefix || e.path.startsWith(prefix))) out.push({ path: e.path, name: noteName(e.path) });
  }
  return prefix ? out.sort((a, b) => a.name.localeCompare(b.name, 'tr')) : [];
}

/** Notları bulanık arayan seçici kaynağı (hızlı geçiş ve birleştirme için). */
export function noteSearch(ws, { exclude = null } = {}) {
  return (q) => {
    const fq = fold(q.trim());
    const recent = ws.session.recent || [];
    const out = [];
    for (const n of ws.index.notes.values()) {
      if (n.path === exclude) continue;
      if (!fq) {
        const r = recent.indexOf(n.path);
        out.push({ score: r === -1 ? -1000 - (Date.now() - (n.mtime || 0)) / 1e9 : 1000 - r, n, alias: '' });
        continue;
      }
      // Her sözcük ayrı eşleşmeli (ad, yol, takma ad ya da başlıkta); puanlar toplanır.
      const fields = [
        [fold(n.name), 0, ''],
        [fold(stripMd(n.path)), -40, ''],
        ...(n.title && n.title !== n.name ? [[fold(n.title), -10, '']] : []),
        ...n.aliases.map((a) => [fold(a), -5, a]),
      ];
      let best = 0;
      let alias = '';
      for (const term of fq.split(/\s+/).filter(Boolean)) {
        let termBest = -1;
        for (const [text, bias, al] of fields) {
          const sc = fuzzyScore(term, text);
          if (sc >= 0 && sc + bias > termBest) {
            termBest = Math.max(0, sc + bias);
            if (al) alias = al;
          }
        }
        if (termBest < 0) {
          best = -1;
          break;
        }
        best += termBest;
      }
      if (best >= 0) out.push({ score: best, n, alias });
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, 60).map(({ n, alias }) => ({
      title: alias || n.name,
      sub: alias ? `${n.name} · ${dirname(n.path) || 'kök'}` : (dirname(n.path) || 'kök'),
      value: n.path,
    }));
  };
}

export function createNoteOps(ws) {
  const { index, vault } = ws;

  async function dailyNote() {
    const s = ws.settings.values;
    const folder = String(s.dailyFolder || '').replace(/^\/+|\/+$/g, '');
    const name = formatDate(new Date(), s.dailyFormat || 'YYYY-MM-DD');
    const path = joinPath(folder, `${safeName(name) || formatDate(new Date())}.md`);
    if (index.exists(path)) return ws.openNote(path);
    if (index.isReadOnly(path)) {
      ws.toast(`Günlük not klasörü salt okunur: ${folder}. Ayarlardan değiştir.`, 'warn');
      return null;
    }
    let content = '';
    if (s.dailyTemplate && index.exists(s.dailyTemplate)) {
      try {
        content = applyTemplate(unwrap(await vault.read(s.dailyTemplate)).content, { title: noteName(path) });
      } catch (err) {
        ws.toast(`Şablon okunamadı: ${errorText(err)}`, 'warn');
      }
    }
    try {
      unwrap(await vault.create(path, content));
    } catch (err) {
      ws.toast(`Günlük not oluşturulamadı: ${errorText(err)}`, 'error');
      return null;
    }
    await index.refresh(path);
    return ws.openNote(path);
  }

  function insertTemplate() {
    const view = ws.tabs.activeView();
    const path = ws.tabs.activePath();
    if (!view || !path) return ws.toast('Önce bir not aç.', 'warn');
    if (index.isReadOnly(path)) return ws.toast('Bu not salt okunur.', 'warn');
    const list = templatesOf(ws);
    if (!list.length) return ws.toast(`Şablon bulunamadı (${ws.settings.values.templatesFolder || 'klasör ayarlı değil'}).`, 'warn');
    openPicker({
      host: ws.root,
      label: 'Şablon ekle',
      placeholder: 'Şablon seç…',
      search: (q) => {
        const fq = fold(q.trim());
        return list
          .map((t) => ({ t, s: fq ? fuzzyScore(fq, fold(t.name)) : 0 }))
          .filter((x) => x.s >= 0)
          .sort((a, b) => b.s - a.s)
          .map(({ t }) => ({ title: t.name, sub: t.path, value: t.path }));
      },
      onChoose: async (tplPath) => {
        try {
          const text = applyTemplate(unwrap(await vault.read(tplPath)).content, { title: noteName(path) });
          view.insertAtCursor(text);
          view.focus();
        } catch (err) {
          ws.toast(`Şablon eklenemedi: ${errorText(err)}`, 'error');
        }
      },
      onClose: () => view.focus(),
    });
    return null;
  }

  async function extractSelection() {
    const view = ws.tabs.activeView();
    const path = ws.tabs.activePath();
    if (!view || !path) return ws.toast('Önce bir not aç.', 'warn');
    if (index.isReadOnly(path)) return ws.toast('Bu not salt okunur.', 'warn');
    const sel = view.getSelection();
    if (!sel || !sel.trim()) return ws.toast('Önce yeni nota taşınacak metni seç.', 'warn');
    const firstLine = sel.trim().split('\n')[0].replace(/^\s*(#+|[-*+>]|\d+[.)])\s*(\[.\]\s*)?/, '').replace(/[*_`[\]]/g, '').replace(/:\s*$/, '');
    const name = await promptDialog({
      title: 'Seçimi yeni nota çıkar',
      label: 'Yeni notun adı',
      value: safeName(firstLine).slice(0, 60) || 'Adsız',
      okText: 'Çıkar',
      validate: (v) => (safeName(v) ? null : 'Geçersiz ad.'),
    });
    if (!name) return view.focus();
    const dir = index.isReadOnly(joinPath(dirname(path), 'x.md')) ? (ws.settings.values.newNoteFolder || '') : dirname(path);
    const target = index.uniquePath(dir, safeName(name), 'md');
    try {
      unwrap(await vault.create(target, sel));
    } catch (err) {
      return ws.toast(`Not oluşturulamadı: ${errorText(err)}`, 'error');
    }
    await index.refresh(target);
    view.replaceSelection(`[[${index.linkTextFor(target, path)}]]`);
    view.focus();
    ws.toast(`“${noteName(target)}” oluşturuldu; seçim bağlantıyla değiştirildi.`);
    return null;
  }

  function mergeInto() {
    const path = ws.tabs.activePath();
    if (!path || !isMd(path)) return ws.toast('Önce bir not aç.', 'warn');
    if (index.isReadOnly(path)) return ws.toast('Bu not salt okunur; birleştirilemez.', 'warn');
    openPicker({
      host: ws.root,
      label: 'Notu başka nota birleştir',
      placeholder: `“${noteName(path)}” hangi notun sonuna eklensin?`,
      search: noteSearch(ws, { exclude: path }),
      onChoose: async (target) => {
        if (index.isReadOnly(target)) return ws.toast('Hedef not salt okunur.', 'warn');
        const ok = await confirmDialog({
          title: 'Notları birleştir',
          message: `“${noteName(path)}” içeriği “${noteName(target)}” notunun sonuna eklenecek ve “${noteName(path)}” çöp kutusuna taşınacak (oradan geri alınabilir). Eski nota verilen bağlantılar değiştirilmez.`,
          okText: 'Birleştir',
          danger: true,
        });
        if (!ok) return null;
        try {
          await ws.tabs.saveAll();
          const src = unwrap(await vault.read(path)).content || '';
          const body = src.replace(/^---\r?\n[\s\S]*?\r?\n(---|\.\.\.)\r?\n?/, '').trim();
          const dst = unwrap(await vault.read(target));
          const sep = dst.content.endsWith('\n') ? '\n' : '\n\n';
          unwrap(await vault.write(target, `${dst.content}${sep}${body}\n`, dst.sha256));
          ws.notifyWritten(target);
          await ws.tabs.closePath(path);
          unwrap(await vault.trash(path));
          await index.refresh(path);
          await ws.openNote(target);
          ws.toast(`Birleştirildi: “${noteName(target)}”.`);
        } catch (err) {
          ws.toast(`Birleştirilemedi: ${errorText(err)}`, 'error');
        }
        return null;
      },
    });
    return null;
  }

  return { dailyNote, insertTemplate, extractSelection, mergeInto };
}

/** Yeni not adı doğrulaması */
export function validateNoteName(v) {
  if (!safeName(v)) return 'Geçersiz ad.';
  if (/[\\/:*?"<>|]/.test(v)) return 'Ad şu karakterleri içeremez: \\ / : * ? " < > |';
  return null;
}

