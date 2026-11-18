// Durum çubuğu: geri bağlantı sayısı, sözcük/karakter, satır:sütun, kayıt durumu, kip.
import { h } from '../../ui/dom.js';
import { num } from '../../ui/format.js';

const MODE_LABEL = { source: 'Kaynak', reading: 'Okuma', split: 'Yan yana' };

export function createStatusBar(container, { onModeClick, onBacklinksClick }) {
  const backlinks = h('button', { class: 'sb-item sb-btn', attrs: { type: 'button', title: 'Geri bağlantılar' }, on: { click: () => onBacklinksClick() } });
  const words = h('span', { class: 'sb-item' });
  const pos = h('span', { class: 'sb-item' });
  const save = h('span', { class: 'sb-item sb-save' });
  const mode = h('button', { class: 'sb-item sb-btn', attrs: { type: 'button', title: 'Kip değiştir (Ctrl+E)' }, on: { click: () => onModeClick() } });
  const el = h('footer', { class: 'nw-status', attrs: { 'aria-label': 'Durum çubuğu' } }, [backlinks, words, pos, save, mode]);
  container.append(el);

  return {
    el,
    clear() {
      for (const x of [backlinks, words, pos, save, mode]) x.hidden = true;
    },
    setStats(s) {
      if (!s) {
        words.hidden = true;
        pos.hidden = true;
        return;
      }
      words.hidden = false;
      pos.hidden = false;
      words.textContent = `${s.selection ? 'Seçim: ' : ''}${num(s.words)} sözcük · ${num(s.chars)} karakter`;
      pos.textContent = `Satır ${num(s.line)}, Sütun ${num(s.col)}`;
    },
    setSave(state) {
      save.hidden = !state;
      save.dataset.state = state || '';
      save.textContent = { saved: 'Kaydedildi', dirty: 'Kaydedilmemiş değişiklik', readonly: 'Salt okunur', saving: 'Kaydediliyor…' }[state] || '';
    },
    setMode(m) {
      mode.hidden = !m;
      mode.textContent = MODE_LABEL[m] || '';
    },
    setBacklinks(n) {
      backlinks.hidden = n === null;
      backlinks.textContent = `${num(n || 0)} geri bağlantı`;
    },
  };
}
