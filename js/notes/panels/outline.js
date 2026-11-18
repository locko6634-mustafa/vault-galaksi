// Ana hat: etkin görünümün başlık listesi; tıklayınca başlığa kaydırır.
import { h, clear } from '../../ui/dom.js';

export function createOutlinePanel(container, ws) {
  const list = h('ul', { class: 'ol-list scroll-thin', attrs: { 'aria-label': 'Ana hat' } });
  const el = h('section', { class: 'nw-panel ol-panel', attrs: { 'aria-label': 'Ana hat' } }, [
    h('div', { class: 'nw-panel__head' }, [h('h2', { class: 'nw-panel__title', text: 'Ana hat' })]),
    list,
  ]);
  container.append(el);
  let items = [];
  let visible = false;
  let stale = true;

  function render() {
    stale = false;
    clear(list);
    if (!items.length) {
      list.append(h('li', { class: 'nw-empty', text: 'Bu notta başlık yok.' }));
      return;
    }
    const min = Math.min(...items.map((i) => i.level));
    const frag = document.createDocumentFragment();
    for (const it of items) {
      const btn = h('button', {
        class: 'ol-row',
        attrs: { type: 'button', title: `Satır ${Number(it.line) + 1}` },
        on: { click: () => ws.scrollActiveTo(it.line, it.text) },
      }, [h('span', { text: it.text })]);
      btn.style.setProperty('--lvl', String(it.level - min));
      frag.append(h('li', {}, [btn]));
    }
    list.append(frag);
  }

  return {
    el,
    setItems(next) {
      items = Array.isArray(next) ? next : [];
      stale = true;
      if (visible) render();
    },
    setVisible(on) {
      visible = on;
      if (on && stale) render();
    },
    destroy() {
      el.remove();
    },
  };
}
