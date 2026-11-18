// "Sayfalar" çekmecesi: filtre, sıralama, gruplara göre bölümlenmiş liste.
import { h, clear } from './dom.js';
import { icon } from './icons.js';
import { daysBetween, fold, num } from './format.js';

const SORTS = [
  { key: 'updated', label: 'Son güncellenen' },
  { key: 'degree', label: 'En bağlantılı' },
  { key: 'new', label: 'Yeni' },
];

// Tek tanım (build_graph.py home.counts ile aynı): bugün dahil son 7 gün = (bugün − 6 gün) ve sonrası;
// "güncellenen" ve "eklenen" kayıtları (receipt) saymaz, "oturum kaydı" yalnız kayıtları sayar.
// Pencere: bugün dahil son `windowDays` gün (graph.json `windowDays`, varsayılan 7)
let windowDays = 7;
const inWeek = (day, today) => {
  const d = daysBetween(day, today);
  return d >= 0 && d <= windowDays - 1;
};
const SCOPES = {
  updated: { label: 'Son 7 günde güncellenen', test: (p, today) => p.group !== 'kayit' && inWeek(p.updated, today) },
  created: { label: 'Son 7 günde eklenen', test: (p, today) => p.group !== 'kayit' && inWeek(p.created, today) },
  records: { label: 'Son 7 günün oturum kayıtları', test: (p, today) => p.group === 'kayit' && inWeek(p.created, today) },
};

/**
 * @param {HTMLElement} root
 * @param {ReturnType<import('./model.js').createModel>} model
 * @param {{ openPage: (id: string) => void, onToggle: (open: boolean) => void }} actions
 */
export function createDrawer(root, model, actions) {
  windowDays = model.windowDays || 7;
  const state = { sort: 'updated', scope: null, query: '', target: null };

  const count = h('span', { class: 'side__count' });
  const close = h('button', {
    class: 'icon-btn',
    attrs: { type: 'button', 'aria-label': 'Sayfalar panelini kapat' },
    on: { click: () => api.close() },
  }, [icon('close', 1.6)]);

  const input = h('input', {
    class: 'search__input',
    attrs: { type: 'search', placeholder: 'Sayfalarda süz…', 'aria-label': 'Sayfalarda süz', autocomplete: 'off', spellcheck: 'false' },
    on: { input: () => { state.query = input.value; render(); } },
  });

  const sortBtns = SORTS.map((s) => h('button', {
    class: 'seg__btn',
    text: s.label,
    attrs: { type: 'button', 'aria-pressed': 'false', 'data-sort': s.key },
    on: { click: () => { state.sort = s.key; render(); } },
  }));

  const scopeText = h('span');
  const scopeChip = h('span', { class: 'scope', attrs: { hidden: true } }, [
    scopeText,
    h('button', {
      attrs: { type: 'button', 'aria-label': 'Süzgeci kaldır' },
      on: { click: () => { state.scope = null; render(); } },
    }, [icon('close', 1.8)]),
  ]);

  const body = h('div', { class: 'side__body scroll-thin' });

  const panel = h('aside', {
    class: 'side is-closed',
    attrs: { id: 'drawer', 'aria-label': 'Sayfalar', inert: true },
  }, [
    h('div', { class: 'side__head' }, [h('h2', { class: 'side__title', text: 'Sayfalar' }), count, close]),
    h('div', { class: 'side__tools' }, [
      h('label', { class: 'search__field side__filter' }, [icon('search', 1.5), input]),
      h('div', { class: 'seg', attrs: { role: 'group', 'aria-label': 'Sıralama' } }, sortBtns),
      scopeChip,
    ]),
    body,
  ]);

  const compare = {
    updated: (a, b) => String(b.updated || '').localeCompare(String(a.updated || '')) || (b.degree || 0) - (a.degree || 0),
    degree: (a, b) => (b.degree || 0) - (a.degree || 0) || String(b.updated || '').localeCompare(String(a.updated || '')),
    new: (a, b) => String(b.created || '').localeCompare(String(a.created || '')) || String(b.updated || '').localeCompare(String(a.updated || '')),
  };

  function render() {
    sortBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sort === state.sort)));
    const scope = state.scope ? SCOPES[state.scope] : null;
    scopeChip.hidden = !scope;
    scopeText.textContent = scope ? scope.label : '';

    const q = fold(state.query).trim();
    const pages = model.pages.filter((p) => {
      if (scope && !scope.test(p, model.today)) return false;
      if (!q) return true;
      return fold(p.title).includes(q) || fold(p.path).includes(q);
    });
    count.textContent = num(pages.length);

    clear(body);
    if (!pages.length) {
      body.append(h('p', { class: 'side__empty', text: 'Bu süzgeçle eşleşen sayfa yok.' }));
      return;
    }

    const byGroup = new Map();
    for (const p of pages) {
      if (!byGroup.has(p.group)) byGroup.set(p.group, []);
      byGroup.get(p.group).push(p);
    }
    const order = [...model.groups.map((g) => g.key), ...[...byGroup.keys()].filter((k) => !model.groupByKey.has(k))];
    let targetEl = null;
    for (const key of order) {
      const list = byGroup.get(key);
      if (!list) continue;
      list.sort(compare[state.sort]);
      const section = h('section', { class: key === state.target ? 'pgroup is-target' : 'pgroup' }, [
        h('h3', { class: 'pgroup__head' }, [
          h('span', { text: model.groupLabel(key) }),
          h('span', { text: num(list.length) }),
        ]),
        h('ul', { class: 'plist' }, list.map((p) => {
          const ideas = Array.isArray(p.ideas) ? p.ideas.length : 0;
          return h('li', {}, [h('button', {
            class: 'prow',
            attrs: { type: 'button', 'aria-label': `${p.title || p.id}, ${num(ideas)} fikir` },
            on: { click: () => actions.openPage(p.id) },
          }, [
            h('span', { class: 'prow__title', text: p.title || p.id }),
            h('span', { class: 'prow__meta', text: `${num(ideas)} fikir`, attrs: { 'aria-hidden': 'true' } }),
          ])]);
        })),
      ]);
      if (key === state.target) targetEl = section;
      body.append(section);
    }
    if (targetEl) {
      body.scrollTop = targetEl.offsetTop - body.offsetTop - 4;
    } else {
      body.scrollTop = 0;
    }
  }

  root.append(panel);

  const api = {
    /** @param {{ sort?: string, scope?: string|null, group?: string|null }} [opts] */
    open(opts = {}) {
      state.sort = opts.sort || state.sort;
      state.scope = opts.scope || null;
      state.target = opts.group || null;
      if (opts.sort || opts.scope || opts.group) {
        state.query = '';
        input.value = '';
      }
      panel.classList.remove('is-closed');
      panel.removeAttribute('inert');
      render();
      state.target = null;
      actions.onToggle(true);
      input.focus({ preventScroll: true });
    },
    close() {
      if (panel.classList.contains('is-closed')) return;
      panel.classList.add('is-closed');
      panel.setAttribute('inert', '');
      actions.onToggle(false);
    },
    isOpen: () => !panel.classList.contains('is-closed'),
    destroy() {
      api.close();
      panel.remove();
    },
  };
  return api;
}
