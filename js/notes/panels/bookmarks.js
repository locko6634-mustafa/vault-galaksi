// Yer imleri: ayarlarda saklanan not listesi; ekle/kaldır komutu ve sağ tık menüsüyle yönetilir.
import { h, clear } from '../../ui/dom.js';
import { icon } from '../shell/icons.js';
import { noteName } from '../core/util.js';

export function createBookmarksPanel(container, ws) {
  const list = h('ul', { class: 'bm-list scroll-thin', attrs: { 'aria-label': 'Yer imleri' } });
  const el = h('section', { class: 'nw-panel bm-panel', attrs: { 'aria-label': 'Yer imleri' } }, [
    h('div', { class: 'nw-panel__head' }, [h('h2', { class: 'nw-panel__title', text: 'Yer imleri' })]),
    list,
  ]);
  container.append(el);

  function render() {
    clear(list);
    const items = ws.bookmarks();
    if (!items.length) {
      list.append(h('li', { class: 'nw-empty', text: 'Henüz yer imi yok. Bir notta komut paletinden “Yer imi ekle/kaldır”ı seç.' }));
      return;
    }
    for (const path of items) {
      const exists = ws.index.exists(path);
      list.append(h('li', { class: 'bm-item' }, [
        h('button', {
          class: `nw-link-row${exists ? '' : ' is-missing'}`,
          attrs: { type: 'button', title: exists ? path : `${path} (bulunamadı)` },
          on: { click: (event) => exists && ws.openNote(path, { newTab: event.ctrlKey || event.metaKey }) },
        }, [icon('bookmark', 1.4), h('span', { text: noteName(path) })]),
        h('button', {
          class: 'nw-icon-btn nw-icon-btn--sm',
          attrs: { type: 'button', 'aria-label': `${noteName(path)} yer imini kaldır`, title: 'Yer imini kaldır' },
          on: { click: () => ws.toggleBookmark(path) },
        }, [icon('close')]),
      ]));
    }
  }

  render();
  const off = ws.onBookmarks(render);
  const offIdx = ws.index.events.on('change', ({ added, removed }) => {
    if (added.length || removed.length) render();
  });
  return {
    el,
    render,
    focus() {
      list.querySelector('button')?.focus();
    },
    destroy() {
      off();
      offIdx();
      el.remove();
    },
  };
}
