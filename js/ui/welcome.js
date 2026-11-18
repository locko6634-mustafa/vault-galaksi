// Karşılama paneli (kare 02, 03): selam, özet (daktilo), SIRADA, yeşil bağlantılar.
// Kalıcıdır: yalnız üstünü örten bir şey açıkken geçici gizlenir (neden kümesi), hepsi
// kapanınca kendiliğinden geri gelir. Kullanıcı elle daraltabilir; tercih saklanır.
import { h, clear, prefersReducedMotion } from './dom.js';
import { icon } from './icons.js';
import { dayShort, greeting, num } from './format.js';

const TYPE_STEP_MS = 22;
const PREF_KEY = 'welcomeCollapsed';
const LS_KEY = 'ikinci-beyin:karsilama-daraltildi';
const NARROW_PX = 1100;

async function loadPref() {
  try {
    const s = window.galaksi?.settings;
    if (s && typeof s.get === 'function') {
      const v = (await s.get())?.[PREF_KEY];
      return typeof v === 'boolean' ? v : null;
    }
  } catch {
    /* localStorage'a düş */
  }
  try {
    const v = localStorage.getItem(LS_KEY);
    return v === null ? null : v === '1';
  } catch {
    return null;
  }
}

function savePref(collapsed) {
  try {
    const s = window.galaksi?.settings;
    if (s && typeof s.set === 'function') {
      Promise.resolve(s.set({ [PREF_KEY]: collapsed })).catch(() => {});
      return;
    }
  } catch {
    /* localStorage'a düş */
  }
  try {
    localStorage.setItem(LS_KEY, collapsed ? '1' : '0');
  } catch {
    /* depolama kapalı */
  }
}

/**
 * @param {HTMLElement} root
 * @param {ReturnType<import('./model.js').createModel>} model
 * @param {{ openPage: (id: string) => void, openDrawer: (opts: object) => void }} actions
 */
export function createWelcome(root, model, actions) {
  const section = h('section', { class: 'welcome', attrs: { 'aria-label': 'Karşılama' } });
  const greet = h('h2', { class: 'welcome__greet' });
  const toggle = h('button', {
    class: 'welcome__toggle',
    attrs: { type: 'button', 'aria-controls': 'welcome-body', 'aria-expanded': 'true' },
    on: { click: () => setCollapsed(!collapsed, true) },
  });
  const body = h('div', { class: 'welcome__body', attrs: { id: 'welcome-body' } });
  section.append(h('div', { class: 'welcome__head' }, [greet, toggle]), body);

  const reasons = new Set();
  const narrowStart = window.innerWidth <= NARROW_PX;
  let collapsed = narrowStart; // dar pencerede tercih ne olursa olsun daraltılmış başlar
  // Daktilo durumu açık bir değişkenle yönetilir (DOM metnine bakılmaz):
  // 'idle' → henüz başlamadı, 'typing' → sürüyor, 'done' → tamamlandı (metin tam, imleç yok).
  let typeState = 'idle';
  let timer = 0;
  let summaryEl = null;
  let summaryText = '';

  function render(m) {
    finishTyping();
    const { home } = m;
    greet.textContent = greeting(m.user);
    clear(body);
    if (home.daysSince !== null) {
      const since = home.daysSince <= 0 ? 'bugün' : `${num(home.daysSince)} gün`;
      body.append(h('p', { class: 'welcome__since', text: `Son oturumundan beri · ${since}` }));
    }
    summaryText = home.summary || '';
    summaryEl = summaryText ? h('p', { class: 'welcome__summary' }) : null;
    if (summaryEl) {
      body.append(summaryEl);
      if (typeState === 'done') summaryEl.textContent = summaryText;
    }

    const coming = home.comingUp.filter((item) => item && item.title).slice(0, 4);
    if (coming.length) {
      body.append(h('h3', { class: 'welcome__label', text: 'Sırada' }));
      const list = h('ul', { class: 'welcome__list' });
      for (const item of coming) {
        const date = item.date ? (item.overdue ? `en geç ${dayShort(item.date)}` : dayShort(item.date)) : '—';
        const canOpen = m.pageById.has(item.page);
        const row = h(canOpen ? 'button' : 'div', {
          class: 'coming',
          attrs: canOpen ? { type: 'button' } : {},
          on: canOpen ? { click: () => actions.openPage(item.page) } : {},
        }, [
          h('span', { class: 'coming__date', text: date }),
          h('span', { class: 'coming__title', text: item.title }),
        ]);
        list.append(h('li', {}, [row]));
      }
      body.append(list);
    }

    const counts = home.counts;
    const links = [
      { n: counts.updated, text: (n) => `${num(n)} sayfa güncellendi →`, go: { sort: 'updated', scope: 'updated' } },
      { n: counts.created, text: (n) => `${num(n)} yeni sayfa →`, go: { sort: 'new', scope: 'created' } },
      { n: counts.records, text: (n) => `${num(n)} oturum kaydı →`, go: { sort: 'new', scope: 'records' } },
    ].filter((l) => Number(l.n) > 0);
    if (links.length) {
      body.append(h('div', { class: 'welcome__links' }, links.map((l) =>
        h('button', {
          class: 'welcome__link',
          text: l.text(l.n),
          attrs: { type: 'button' },
          on: { click: () => actions.openDrawer(l.go) },
        }))));
    }
    maybeType();
  }

  // Daktilo efekti: harfler sırayla görünür olur, imleç en son başlayan harfin ardında.
  function maybeType() {
    if (typeState !== 'idle' || !summaryEl || reasons.size || collapsed) return;
    if (prefersReducedMotion()) {
      typeState = 'done';
      summaryEl.textContent = summaryText;
      return;
    }
    typeState = 'typing';
    const target = summaryEl;
    target.setAttribute('aria-label', summaryText);
    const chars = [...summaryText].map((ch) => h('span', { class: 'tw-ch', text: ch, attrs: { 'aria-hidden': 'true' } }));
    const caret = h('span', { class: 'tw-caret', attrs: { 'aria-hidden': 'true' } });
    target.replaceChildren(...chars, caret);
    let i = 0;
    const step = () => {
      chars[i].classList.add('is-on');
      chars[i].after(caret);
      i += 1;
      timer = i < chars.length ? window.setTimeout(step, TYPE_STEP_MS) : window.setTimeout(finishTyping, 1400);
    };
    timer = window.setTimeout(step, 450);
  }

  /** Daktiloyu kesin olarak "tamamlandı"ya çeker: tüm metin düz görünür, imleç DOM'dan kalkar. */
  function finishTyping() {
    if (timer) {
      window.clearTimeout(timer);
      timer = 0;
    }
    if (typeState !== 'typing') return;
    typeState = 'done';
    if (summaryEl) {
      summaryEl.textContent = summaryText; // span'ler ve imleç gider
      summaryEl.removeAttribute('aria-label');
    }
    updateClamp();
  }

  /** Uzun özet: en çok ~8 satır, "devamı" ile açılır (hiçbir öğe kırpılmaz). */
  let expanded = false;
  const moreBtn = h('button', {
    class: 'welcome__more',
    text: 'devamı',
    attrs: { type: 'button', hidden: true },
    on: {
      click: () => {
        expanded = !expanded;
        updateClamp();
      },
    },
  });
  function updateClamp() {
    if (!summaryEl) return;
    if (moreBtn.parentNode !== body || moreBtn.previousSibling !== summaryEl) summaryEl.after(moreBtn);
    summaryEl.classList.toggle('is-clamped', !expanded);
    const overflow = summaryEl.scrollHeight > summaryEl.clientHeight + 2;
    moreBtn.hidden = !(overflow || expanded) || typeState === 'typing';
    moreBtn.textContent = expanded ? 'daha az' : 'devamı';
  }

  function applyVisibility() {
    const hidden = reasons.size > 0;
    if (hidden) finishTyping(); // gizlenme anında yazı tamamlanır
    section.classList.toggle('is-hidden', hidden);
    section.dataset.hiddenBy = [...reasons].join(' ');
    if (hidden) {
      section.setAttribute('inert', '');
      finishTyping();
    } else {
      section.removeAttribute('inert');
      maybeType();
    }
  }

  function setCollapsed(next, persist) {
    collapsed = Boolean(next);
    section.classList.toggle('is-collapsed', collapsed);
    body.hidden = collapsed;
    toggle.setAttribute('aria-expanded', String(!collapsed));
    const label = collapsed ? 'Brifingi aç' : 'Brifingi daralt';
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    toggle.replaceChildren(icon(collapsed ? 'expand' : 'collapse', 1.6), h('span', { class: 'welcome__toggle-text', text: collapsed ? 'Brifing' : '' }));
    if (collapsed) finishTyping();
    else {
      maybeType();
      updateClamp();
    }
    if (persist) savePref(collapsed);
  }

  render(model);
  setCollapsed(collapsed, false);
  root.append(section);
  loadPref().then((pref) => {
    if (!narrowStart && pref !== null && pref !== collapsed) setCollapsed(pref, false);
  });

  return {
    /** Geçici gizleme nedeni ekler/kaldırır (pano, çekmece, grup, çalışma alanı…). */
    setHidden(reason, on) {
      if (on) reasons.add(reason);
      else reasons.delete(reason);
      applyVisibility();
    },
    /** graph.onUpdated: içerik yerinde yenilenir, görünürlük değişmez. */
    update(nextModel) {
      render(nextModel);
      updateClamp();
    },
    toggleCollapsed() {
      setCollapsed(!collapsed, true);
    },
    isVisible: () => reasons.size === 0,
    isCollapsed: () => collapsed,
    reasons: () => [...reasons],
  };
}
