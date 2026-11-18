// "Ana Sayfa" pano modalı (kare 09, 10).
import { h, clear } from './dom.js';
import { icon } from './icons.js';
import { dayLong, num, num1 } from './format.js';
import { spark, dailyBars, hbars } from './charts.js';
import { createSearchIndex } from './search.js';

/**
 * @param {HTMLElement} root
 * @param {ReturnType<import('./model.js').createModel>} model
 * @param {{ openPage: (id: string, ideaIndex?: number|null) => void, focusGroup: (key: string) => void, onToggle: (open: boolean) => void }} actions
 */
export function createDashboard(root, model, actions) {
  const search = createSearchIndex(model);
  const { stats } = model;

  const dialog = h('dialog', { class: 'dash', attrs: { 'aria-labelledby': 'dash-title' } });
  const scroller = h('div', { class: 'dash__scroll scroll-thin' });
  dialog.append(scroller);

  // 'close' olayına güvenmeden kapanışı tek yerden bildir (olay gecikse de durum doğru kalır)
  let shown = false;
  const closeDialog = () => {
    if (dialog.open) dialog.close();
    onClosed();
  };
  const onClosed = () => {
    if (!shown) return;
    shown = false;
    input.value = '';
    renderResults();
    actions.onToggle(false);
  };

  const go = (fn) => {
    closeDialog();
    fn();
  };

  // Başlık
  scroller.append(h('div', { class: 'dash__head' }, [
    h('h2', { class: 'dash__title', text: 'Ana Sayfa', attrs: { id: 'dash-title' } }),
    model.generated ? h('span', { class: 'chip-date', text: dayLong(model.generated) }) : null,
    h('button', {
      class: 'icon-btn',
      attrs: { type: 'button', 'aria-label': 'Kapat' },
      on: { click: () => closeDialog() },
    }, [icon('close', 1.6)]),
  ]));

  // Arama
  const input = h('input', {
    class: 'search__input',
    attrs: {
      type: 'search',
      placeholder: 'Tüm sayfalarda ve kayıtlarda ara…',
      'aria-label': 'Tüm sayfalarda ve kayıtlarda ara',
      autocomplete: 'off',
      spellcheck: 'false',
      role: 'combobox',
      'aria-expanded': 'false',
      'aria-controls': 'dash-results',
      'aria-autocomplete': 'list',
    },
  });
  const results = h('ul', { class: 'search__results scroll-thin', attrs: { id: 'dash-results', role: 'listbox', hidden: true } });
  let hits = [];
  let active = -1;

  const renderResults = () => {
    clear(results);
    const q = input.value.trim();
    if (!q) {
      results.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      return;
    }
    hits = search(q);
    active = hits.length ? 0 : -1;
    if (!hits.length) {
      results.append(h('li', { class: 'search__empty', text: 'Eşleşen sayfa yok.' }));
    }
    hits.forEach((hit, i) => {
      const idea = hit.ideaIndex !== null ? hit.page.ideas?.[hit.ideaIndex]?.title : null;
      const meta = idea ? `Fikir: ${idea} · ${model.groupLabel(hit.page.group)}` : `${model.groupLabel(hit.page.group)} · ${hit.page.path || hit.page.id}`;
      const btn = h('button', {
        class: i === active ? 'result is-active' : 'result',
        attrs: { type: 'button', role: 'option', id: `dash-hit-${i}`, tabindex: '-1', 'aria-selected': String(i === active) },
        on: { click: () => choose(i) },
      }, [
        h('span', { class: 'result__title', text: hit.page.title || hit.page.id }),
        h('span', { class: 'result__meta', text: meta }),
      ]);
      results.append(h('li', {}, [btn]));
    });
    results.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    syncActive();
  };

  const syncActive = () => {
    results.querySelectorAll('.result').forEach((el, i) => {
      el.classList.toggle('is-active', i === active);
      el.setAttribute('aria-selected', String(i === active));
      if (i === active) el.scrollIntoView({ block: 'nearest' });
    });
    if (active >= 0) input.setAttribute('aria-activedescendant', `dash-hit-${active}`);
    else input.removeAttribute('aria-activedescendant');
  };

  const choose = (i) => {
    const hit = hits[i];
    if (!hit) return;
    go(() => actions.openPage(hit.page.id, hit.ideaIndex));
  };

  input.addEventListener('input', renderResults);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && hits.length) {
      event.preventDefault();
      active = (active + 1) % hits.length;
      syncActive();
    } else if (event.key === 'ArrowUp' && hits.length) {
      event.preventDefault();
      active = (active - 1 + hits.length) % hits.length;
      syncActive();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(active);
    } else if (event.key === 'Escape' && input.value) {
      event.preventDefault();
      event.stopPropagation();
      input.value = '';
      renderResults();
    }
  });

  scroller.append(h('div', { class: 'search' }, [
    h('label', { class: 'search__field' }, [icon('search', 1.5), input]),
    results,
  ]));

  // İstatistik kartları
  const groupCount = model.groups.length;
  const card = (mod, value, label, sub, chip, sparkValues) =>
    h('article', { class: `stat ${mod}` }, [
      h('p', { class: 'stat__num', text: num(value) }),
      h('p', { class: 'stat__label', text: label }),
      h('p', { class: 'stat__sub', text: sub }),
      chip ? h('span', { class: 'stat__chip', text: chip }) : null,
      spark(sparkValues),
    ]);

  scroller.append(h('div', { class: 'stats' }, [
    card('stat--orange', stats.pages ?? model.pages.length, 'Sayfalar', `${num(groupCount)} grupta`,
      Number.isFinite(model.home.counts.created) ? `+${num(model.home.counts.created)} yeni` : '', stats.spark.pages),
    card('stat--green', stats.ideas, 'Fikirler', 'tüm sayfalardaki bölümler',
      Number.isFinite(stats.ideasPerPage) ? `${num1(stats.ideasPerPage)} / sayfa` : '', stats.spark.ideas),
    card('stat--blue', stats.links, 'Bağlantılar', 'sayfalar arası',
      Number.isFinite(stats.linksPerPage) ? `${num1(stats.linksPerPage)} / sayfa` : '', stats.spark.links),
    card('stat--purple', stats.updatedWeek, 'Bu hafta güncellenen', '7 günde değişen sayfa',
      Number.isFinite(stats.updatedWeekPct) ? `%${num(stats.updatedWeekPct)}` : '', stats.spark.updated),
  ]));

  // Üçlü satır
  const panel = (dot, title, sub) => {
    const el = h('section', { class: 'panel' }, [
      h('h3', { class: 'panel__title', text: title }),
      h('p', { class: 'panel__sub', text: sub }),
    ]);
    el.style.setProperty('--dot', dot);
    return el;
  };

  const updatedPanel = panel('var(--c-purple)', 'Güncellenen sayfalar', 'Gün başına, son 30 gün');
  updatedPanel.append(dailyBars(stats.updatedPerDay));

  const groupsPanel = panel('var(--c-green)', 'Gruplara göre fikirler', 'Grup başına bölüm · tıkla, oraya uç');
  groupsPanel.append(hbars(model.groups.slice(0, 6).map((g) => ({
    name: g.label,
    value: g.ideas,
    label: `${g.label}: ${num(g.pages)} sayfada ${num(g.ideas)} fikir. Gruba uç.`,
    tip: [g.label, `${num(g.pages)} sayfada ${num(g.ideas)} fikir`],
    onClick: () => go(() => actions.focusGroup(g.key)),
  })), 'var(--c-green)', groupsPanel));

  const topPanel = panel('var(--c-blue)', 'En bağlantılı sayfalar', 'Diğer sayfalara bağlantı · tıkla, aç');
  topPanel.append(hbars(stats.topConnected.filter((t) => t && t.page).slice(0, 6).map((t) => ({
    name: t.title || t.page,
    value: t.degree,
    label: `${t.title || t.page}: ${num(t.degree)} bağlantı. Sayfayı aç.`,
    onClick: () => go(() => actions.openPage(t.page)),
  })), 'var(--c-blue)', topPanel));

  scroller.append(h('div', { class: 'row3' }, [updatedPanel, groupsPanel, topPanel]));

  // İkili satır
  const feed = (title, items) => h('section', { class: 'panel panel--list' }, [
    h('h3', { class: 'panel__caps', text: title }),
    items.length
      ? h('ul', { class: 'feed' }, items.map((it) => h('li', {}, [
        h('button', {
          class: 'feed__item',
          attrs: { type: 'button' },
          on: { click: () => go(() => actions.openPage(it.page)) },
        }, [
          h('span', { class: 'feed__title', text: it.title }),
          h('span', { class: 'feed__meta', text: it.meta }),
        ]),
      ])))
      : h('p', { class: 'feed__meta', text: 'Henüz kayıt yok.' }),
  ]);

  const recent = stats.recent.filter((r) => r && r.page).slice(0, 8).map((r) => ({
    page: r.page,
    title: r.title || r.page,
    meta: `Güncellendi · ${model.groupLabel(r.group)}`,
  }));
  const records = stats.records.filter((r) => r && r.page).slice(0, 8).map((r) => ({
    page: r.page,
    title: r.title || r.page,
    meta: `Özet tarihi ${r.date || ''}`.trim(),
  }));

  scroller.append(h('div', { class: 'row2' }, [
    feed('Son etkinlik', recent),
    feed('En yeni oturum özetleri', records),
  ]));

  // Davranış
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeDialog();
  });
  dialog.addEventListener('close', onClosed);

  root.append(dialog);

  return {
    open() {
      if (dialog.open) return;
      scroller.scrollTop = 0;
      dialog.showModal();
      shown = true;
      input.focus();
      actions.onToggle(true);
    },
    close() {
      closeDialog();
    },
    isOpen: () => dialog.open,
    destroy() {
      closeDialog();
      dialog.remove();
    },
  };
}
