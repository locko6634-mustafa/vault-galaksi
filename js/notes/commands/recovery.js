// Dosya kurtarma: etkin notun kayıtlı anlık görüntüleri, önizleme ve geri yükleme.
import { h, clear } from '../../ui/dom.js';
import { modal, confirmDialog } from '../shell/dialogs.js';
import { errorText, noteName, unwrap } from '../core/util.js';
import { num } from '../../ui/format.js';

const timeFmt = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'short' });

export async function openRecovery(ws, path = ws.tabs.activePath()) {
  if (!path) return ws.toast('Önce bir not aç.', 'warn');
  let versions = [];
  try {
    versions = unwrap(await ws.vault.history(path)).versions || [];
  } catch (err) {
    return ws.toast(`Sürümler alınamadı: ${errorText(err)}`, 'error');
  }
  const list = h('ul', { class: 'rc-list scroll-thin', attrs: { role: 'listbox', 'aria-label': 'Kayıtlı sürümler' } });
  const preview = h('pre', { class: 'rc-preview scroll-thin', attrs: { tabindex: '0', 'aria-label': 'Sürüm önizlemesi' } });
  let chosen = null;
  let chosenContent = null;

  async function pick(v, btn) {
    list.querySelectorAll('[aria-selected="true"]').forEach((x) => x.setAttribute('aria-selected', 'false'));
    btn.setAttribute('aria-selected', 'true');
    chosen = v;
    chosenContent = null;
    preview.textContent = 'Yükleniyor…';
    try {
      chosenContent = unwrap(await ws.vault.readVersion(path, v.id)).content ?? '';
      if (chosen === v) preview.textContent = chosenContent || '(boş)';
    } catch (err) {
      preview.textContent = `Okunamadı: ${errorText(err)}`;
    }
  }

  clear(list);
  if (!versions.length) {
    list.append(h('li', { class: 'nw-empty', text: 'Bu dosya için kayıtlı sürüm yok. Sürümler her üzerine yazma, yeniden adlandırma ve silme öncesinde alınır.' }));
  }
  for (const v of versions) {
    const btn = h('button', {
      class: 'rc-row',
      attrs: { type: 'button', role: 'option', 'aria-selected': 'false' },
      on: { click: () => pick(v, btn) },
    }, [
      h('span', { text: timeFmt.format(new Date(v.time)) }),
      h('span', { class: 'rc-row__size', text: `${num(v.size)} bayt` }),
    ]);
    list.append(h('li', {}, [btn]));
  }

  const body = h('div', { class: 'rc' }, [list, preview]);
  const result = await modal({
    title: `Dosya kurtarma · ${noteName(path)}`,
    body,
    className: 'nw-dialog--wide',
    buttons: [
      { label: 'Kapat', value: null },
      { label: 'Bu sürümü geri yükle', kind: 'primary', value: () => (chosenContent !== null ? chosenContent : null) },
    ],
    onOpen: () => {
      const first = list.querySelector('.rc-row');
      if (first) first.click();
    },
  });
  if (typeof result !== 'string') return null;
  if (ws.index.isReadOnly(path)) return ws.toast('Bu dosya salt okunur; geri yüklenemez.', 'warn');
  const ok = await confirmDialog({
    title: 'Sürümü geri yükle',
    message: `“${noteName(path)}” içeriği seçilen sürümle değiştirilecek. Şimdiki içerik de kurtarma listesine kaydedilir.`,
    okText: 'Geri yükle',
  });
  if (!ok) return null;
  try {
    await ws.tabs.saveAll();
    const cur = unwrap(await ws.vault.read(path));
    // snapshot:'force' → o anki içerik de (5 dk sınırına bakılmadan) sürüm olarak saklanır
    unwrap(await ws.vault.write(path, result, cur.sha256, { snapshot: 'force' }));
    ws.notifyWritten(path);
    ws.toast('Sürüm geri yüklendi.');
  } catch (err) {
    ws.toast(`Geri yüklenemedi: ${errorText(err)}`, 'error');
  }
  return null;
}
