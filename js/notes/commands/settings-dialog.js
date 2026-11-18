// Ayarlar penceresi: kasa yolu, günlük not, şablon, editör ve güç ayarları.
import { h } from '../../ui/dom.js';
import { modal } from '../shell/dialogs.js';
import { formatDate } from '../core/util.js';

const FIELDS = [
  { section: 'Kasa' },
  { key: 'vaultPath', label: 'Kasa yolu', type: 'text', note: 'Yeniden başlatınca geçerli olur. Boş: varsayılan (~/Masaüstü/Vault).' },
  { section: 'Günlük notlar ve şablonlar' },
  { key: 'dailyFolder', label: 'Günlük not klasörü', type: 'text' },
  { key: 'dailyFormat', label: 'Günlük not ad biçimi', type: 'text', note: 'YYYY, MM, DD, HH, mm belirteçleri.' },
  { key: 'dailyTemplate', label: 'Günlük not şablonu (yol, isteğe bağlı)', type: 'text' },
  { key: 'templatesFolder', label: 'Şablon klasörü', type: 'text' },
  { key: 'newNoteFolder', label: 'Yeni notların klasörü (boş: kök)', type: 'text' },
  { section: 'Editör' },
  { key: 'fontSize', label: 'Yazı boyutu (px)', type: 'number', min: 11, max: 28 },
  { key: 'lineNumbers', label: 'Satır numaraları', type: 'checkbox' },
  { key: 'foldGutter', label: 'Başlık ve girinti katlama', type: 'checkbox' },
  { key: 'readableLineLength', label: 'Okunabilir satır uzunluğu', type: 'checkbox' },
  { key: 'spellcheck', label: 'Yazım denetimi (Türkçe)', type: 'checkbox' },
  { key: 'autosaveMs', label: 'Otomatik kayıt gecikmesi (ms)', type: 'number', min: 300, max: 30000, step: 100 },
  { key: 'defaultMode', label: 'Varsayılan kip', type: 'select', options: [['source', 'Kaynak'], ['reading', 'Okuma'], ['split', 'Yan yana']] },
  { section: 'Performans' },
  { key: 'lowPower', label: 'Düşük güç modu (galaksi animasyonunu azaltır)', type: 'checkbox' },
];

export async function openSettings(ws) {
  const values = ws.settings.values;
  const inputs = new Map();
  const body = h('div', { class: 'st scroll-thin' });
  let group = null;
  for (const f of FIELDS) {
    if (f.section) {
      group = h('fieldset', { class: 'st-group' }, [h('legend', { class: 'st-group__title', text: f.section })]);
      body.append(group);
      continue;
    }
    const id = `st-${f.key}`;
    let input;
    if (f.type === 'checkbox') {
      input = h('input', { attrs: { type: 'checkbox', id } });
      input.checked = Boolean(values[f.key]);
    } else if (f.type === 'select') {
      input = h('select', { class: 'nw-input', attrs: { id } }, f.options.map(([v, l]) => h('option', { text: l, attrs: { value: v } })));
      input.value = values[f.key] || f.options[0][0];
    } else {
      input = h('input', { class: 'nw-input', attrs: { type: f.type, id, min: f.min, max: f.max, step: f.step, spellcheck: 'false', autocomplete: 'off' } });
      input.value = values[f.key] ?? '';
    }
    inputs.set(f.key, { input, f });
    const note = f.key === 'dailyFormat'
      ? h('span', { class: 'st-note', text: `Örnek: ${formatDate(new Date(), values.dailyFormat || 'YYYY-MM-DD')}` })
      : f.note ? h('span', { class: 'st-note', text: f.note }) : null;
    if (f.key === 'dailyFormat') {
      input.addEventListener('input', () => {
        note.textContent = `Örnek: ${formatDate(new Date(), input.value || 'YYYY-MM-DD')}`;
      });
    }
    group.append(h('div', { class: `st-row${f.type === 'checkbox' ? ' st-row--check' : ''}` }, [
      h('label', { class: 'st-row__label', text: f.label, attrs: { for: id } }),
      input,
      note,
    ]));
  }

  const res = await modal({
    title: 'Ayarlar',
    body,
    className: 'nw-dialog--wide',
    buttons: [
      { label: 'Vazgeç', value: null },
      {
        label: 'Kaydet',
        kind: 'primary',
        value: () => {
          const patch = {};
          for (const [key, { input, f }] of inputs) {
            if (f.type === 'checkbox') patch[key] = input.checked;
            else if (f.type === 'number') {
              const n = Number(input.value);
              patch[key] = Number.isFinite(n) ? Math.min(f.max ?? n, Math.max(f.min ?? n, n)) : values[key];
            } else patch[key] = input.value.trim();
          }
          return patch;
        },
      },
    ],
  });
  if (!res) return;
  const vaultChanged = res.vaultPath !== (values.vaultPath || '');
  ws.settings.set(res);
  ws.settings.flush();
  ws.toast(vaultChanged ? 'Ayarlar kaydedildi. Kasa yolu yeniden başlatınca değişir.' : 'Ayarlar kaydedildi.');
}
