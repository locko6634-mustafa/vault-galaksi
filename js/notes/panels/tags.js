// Etiket paneli: kasadaki etiketler ve sayıları; etikete tıklayınca o etiketli notlar açılır.
import { h, clear } from '../../ui/dom.js';
import { icon } from '../shell/icons.js';
import { debounce, fold } from '../core/util.js';
import { num } from '../../ui/format.js';

export function createTagsPanel(container, ws) {
  const { index } = ws;
  const filter = h('input', {
    class: 'nw-input nw-input--search',
    attrs: { type: 'search', placeholder: 'Etiketleri süz…', 'aria-label': 'Etiketleri süz', autocomplete: 'off', spellcheck: 'false' },
  });
  const list = h('ul', { class: 'tg-list scroll-thin', attrs: { 'aria-label': 'Etiketler' } });
  const el = h('section', { class: 'nw-panel tg-panel', attrs: { 'aria-label': 'Etiketler' } }, [
    h('div', { class: 'nw-panel__head' }, [h('h2', { class: 'nw-panel__title', text: 'Etiketler' })]),
    h('div', { class: 'sr-bar' }, [h('label', { class: 'nw-search' }, [icon('tag'), filter])]),
    list,
  ]);
  container.append(el);
  const open = new Set();
  let visible = false;
  let stale = true;

  function render() {
    stale = false;
    const q = fold(filter.value.trim().replace(/^#/, ''));
    const tags = index.tags().filter((t) => !q || fold(t.tag).includes(q));
    clear(list);
    if (!tags.length) {
      list.append(h('li', { class: 'nw-empty', text: q ? 'Eşleşen etiket yok.' : 'Kasada etiket yok.' }));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const t of tags) {
      const key = t.tag.toLocaleLowerCase('tr-TR');
      const isOpen = open.has(key);
      const btn = h('button', {
        class: 'tg-row',
        attrs: { type: 'button', 'aria-expanded': String(isOpen) },
        on: {
          click: () => {
            if (open.has(key)) open.delete(key);
            else open.add(key);
            render();
          },
        },
      }, [h('span', { class: 'tg-row__tag', text: `#${t.tag}` }), h('span', { class: 'tg-row__count', text: num(t.count) })]);
      const li = h('li', {}, [btn]);
      if (isOpen) {
        const sub = h('ul', { class: 'tg-notes' });
        for (const n of index.notesWithTag(t.tag).sort((a, b) => a.name.localeCompare(b.name, 'tr'))) {
          sub.append(h('li', {}, [h('button', {
            class: 'nw-link-row',
            attrs: { type: 'button', title: n.path },
            on: { click: (event) => ws.openNote(n.path, { newTab: event.ctrlKey || event.metaKey }) },
          }, [h('span', { text: n.name })])]));
        }
        li.append(sub);
      }
      frag.append(li);
    }
    list.append(frag);
  }

  filter.addEventListener('input', debounce(render, 120));
  const off = index.events.on('change', () => {
    if (visible) renderSoon();
    else stale = true;
  });
  const renderSoon = debounce(render, 300);

  return {
    el,
    /** Panel görünür olduğunda çizer (gizliyken iş yapmaz). */
    setVisible(on) {
      visible = on;
      if (on && stale) render();
    },
    /** İsteğe bağlı etiketle: süzgeci doldurur ve etiketi açar (okuma görünümünde #etikete tıklama). */
    focus(tag) {
      if (typeof tag === 'string' && tag) {
        filter.value = tag;
        open.add(tag.toLocaleLowerCase('tr-TR'));
        render();
      }
      filter.focus();
    },
    destroy() {
      off();
      renderSoon.cancel();
      el.remove();
    },
  };
}
