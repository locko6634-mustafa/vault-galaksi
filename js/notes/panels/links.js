// Geri bağlantılar (bağlam satırıyla) ve giden bağlantılar (çözülemeyenler soluk) panelleri.
import { h, clear } from '../../ui/dom.js';
import { debounce, noteName } from '../core/util.js';
import { num } from '../../ui/format.js';

function groupByPath(list) {
  const map = new Map();
  for (const b of list) {
    if (!map.has(b.path)) map.set(b.path, []);
    map.get(b.path).push(b);
  }
  return map;
}

export function createBacklinksPanel(container, ws) {
  const count = h('span', { class: 'nw-panel__count' });
  const list = h('div', { class: 'ln-list scroll-thin' });
  const el = h('section', { class: 'nw-panel ln-panel', attrs: { 'aria-label': 'Geri bağlantılar' } }, [
    h('div', { class: 'nw-panel__head' }, [h('h2', { class: 'nw-panel__title', text: 'Geri bağlantılar' }), count]),
    list,
  ]);
  container.append(el);
  let path = null;
  let visible = false;
  let stale = true;

  function render() {
    stale = false;
    clear(list);
    if (!path) {
      count.textContent = '';
      list.append(h('p', { class: 'nw-empty', text: 'Açık not yok.' }));
      return;
    }
    const groups = groupByPath(ws.index.backlinks(path));
    count.textContent = num(groups.size);
    if (!groups.size) {
      list.append(h('p', { class: 'nw-empty', text: 'Bu nota bağlantı veren not yok.' }));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const [src, refs] of groups) {
      const lines = h('ul', { class: 'ln-ctx' });
      for (const r of refs) {
        lines.append(h('li', {}, [h('button', {
          class: 'ln-ctx__row',
          attrs: { type: 'button', title: `Satır ${r.line}` },
          on: { click: (event) => ws.openNote(src, { line: r.line, newTab: event.ctrlKey || event.metaKey }) },
        }, [h('span', { class: 'ln-ctx__text', text: r.text || '' })])]));
      }
      frag.append(h('div', { class: 'ln-group' }, [
        h('button', {
          class: 'nw-link-row ln-group__head',
          attrs: { type: 'button', title: src },
          on: { click: (event) => ws.openNote(src, { newTab: event.ctrlKey || event.metaKey }) },
        }, [h('span', { text: noteName(src) }), h('span', { class: 'nw-link-row__meta', text: num(refs.length) })]),
        lines,
      ]));
    }
    list.append(frag);
  }

  const renderSoon = debounce(() => visible && render(), 250);
  const off = ws.index.events.on('change', () => {
    stale = true;
    renderSoon();
  });
  return {
    el,
    setPath(p) {
      path = p;
      stale = true;
      if (visible) render();
    },
    setVisible(on) {
      visible = on;
      if (on && stale) render();
    },
    destroy() {
      off();
      renderSoon.cancel();
      el.remove();
    },
  };
}

export function createOutgoingPanel(container, ws) {
  const count = h('span', { class: 'nw-panel__count' });
  const list = h('ul', { class: 'ln-out scroll-thin' });
  const el = h('section', { class: 'nw-panel ln-panel', attrs: { 'aria-label': 'Giden bağlantılar' } }, [
    h('div', { class: 'nw-panel__head' }, [h('h2', { class: 'nw-panel__title', text: 'Giden bağlantılar' }), count]),
    list,
  ]);
  container.append(el);
  let path = null;
  let visible = false;
  let stale = true;

  function render() {
    stale = false;
    clear(list);
    if (!path) {
      count.textContent = '';
      return;
    }
    const out = ws.index.outgoing(path);
    count.textContent = num(out.length);
    if (!out.length) {
      list.append(h('li', { class: 'nw-empty', text: 'Bu notta bağlantı yok.' }));
      return;
    }
    out.sort((a, b) => Number(!a.path) - Number(!b.path) || (a.path || a.target).localeCompare(b.path || b.target, 'tr'));
    for (const o of out) {
      const resolved = Boolean(o.path);
      list.append(h('li', {}, [h('button', {
        class: `nw-link-row${resolved ? '' : ' is-missing'}`,
        attrs: { type: 'button', title: resolved ? o.path : `“${o.target}” henüz yok · tıkla, oluştur` },
        on: {
          click: (event) => ws.openNote(o.path || o.target, { newTab: event.ctrlKey || event.metaKey, createIfMissing: !resolved }),
        },
      }, [
        h('span', { text: resolved ? noteName(o.path) : o.target }),
        h('span', { class: 'nw-link-row__meta', text: resolved ? (o.count > 1 ? `×${num(o.count)}` : '') : 'yok' }),
      ])]));
    }
  }

  const renderSoon = debounce(() => visible && render(), 250);
  const off = ws.index.events.on('change', ({ changed, added, removed }) => {
    if (changed.includes(path) || added.length || removed.length) {
      stale = true;
      renderSoon();
    }
  });
  return {
    el,
    setPath(p) {
      path = p;
      stale = true;
      if (visible) render();
    },
    setVisible(on) {
      visible = on;
      if (on && stale) render();
    },
    destroy() {
      off();
      renderSoon.cancel();
      el.remove();
    },
  };
}
