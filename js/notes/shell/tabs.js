// Sekmeli editör alanı: sekme şeridi (sürükleyerek sırala, orta tıkla kapat, kirli işareti),
// sekme başına gezinme geçmişi (Alt+←/→), görünümlerin tembel kurulumu.
import { h } from '../../ui/dom.js';
import { icon } from './icons.js';
import { extname, IMAGE_EXT, noteName, basename, unwrap } from '../core/util.js';
import { modal } from './dialogs.js';

const NOTE_EXT = new Set(['md', 'markdown', 'txt', 'json', 'py', 'sh', 'js', 'mjs', 'css', 'html', 'yml', 'yaml', 'toml', 'csv', 'desktop', 'ini', 'cfg']);
const HISTORY_MAX = 50;
// Paneller satırı 1 tabanlı verir; görünüm (editör sözleşmesi) 0 tabanlı bekler.
const toZero = (line) => (Number.isFinite(Number(line)) && Number(line) > 0 ? Number(line) - 1 : undefined);

export const kindOf = (path) => {
  const ext = extname(path);
  if (!ext || NOTE_EXT.has(ext)) return 'note';
  if (IMAGE_EXT.has(ext)) return 'image';
  if (ext === 'canvas') return 'canvas';
  return 'unsupported';
};

/**
 * @param {{ strip: HTMLElement, panes: HTMLElement, ws: object }} opts
 */
export function createTabs({ strip, panes, ws }) {
  /** @type {Array<any>} */
  const tabs = [];
  let active = null;
  let seq = 0;

  const emptyPane = h('div', { class: 'nw-empty-pane' }, [
    h('p', { class: 'nw-empty-pane__title', text: 'Açık not yok' }),
    h('div', { class: 'nw-empty-pane__actions' }, [
      ['Yeni not', 'Ctrl+N', 'notes:new-note'],
      ['Notu bul', 'Ctrl+O', 'notes:quick-switcher'],
      ['Günlük not', '', 'notes:daily-note'],
      ['Komut paleti', 'Ctrl+P', 'notes:command-palette'],
    ].map(([label, key, id]) => h('button', {
      class: 'nw-btn nw-btn--ghost',
      attrs: { type: 'button' },
      on: { click: () => ws.commands.run(id) },
    }, [h('span', { text: label }), key ? h('kbd', { text: key }) : null]))),
  ]);
  panes.append(emptyPane);

  function tabEl(tab) {
    const title = h('span', { class: 'nw-tab__title' });
    const dot = h('span', { class: 'nw-tab__dirty', attrs: { 'aria-hidden': 'true' } });
    const close = h('button', {
      class: 'nw-tab__close',
      attrs: { type: 'button', tabindex: '-1', 'aria-label': 'Sekmeyi kapat' },
      on: {
        click: (event) => {
          event.stopPropagation();
          api.close(tab);
        },
      },
    }, [icon('close', 1.6)]);
    const el = h('div', {
      class: 'nw-tab',
      attrs: { role: 'tab', tabindex: '-1', draggable: 'true', 'aria-selected': 'false', id: `nw-tab-${tab.id}`, 'aria-controls': `nw-pane-${tab.id}` },
      on: {
        click: () => api.activate(tab),
        auxclick: (event) => {
          if (event.button === 1) {
            event.preventDefault();
            api.close(tab);
          }
        },
        mousedown: (event) => {
          if (event.button === 1) event.preventDefault(); // otomatik kaydırmayı engelle
        },
      },
    }, [title, dot, close]);
    tab.el = el;
    tab.titleEl = title;
    return el;
  }

  function updateTabLabel(tab) {
    const name = tab.path ? (tab.kind === 'note' && /\.md$/i.test(tab.path) ? noteName(tab.path) : basename(tab.path)) : 'Yeni sekme';
    tab.titleEl.textContent = name;
    tab.el.title = tab.path || '';
    tab.el.classList.toggle('is-dirty', Boolean(tab.dirty));
    tab.el.setAttribute('aria-label', `${name}${tab.dirty ? ', kaydedilmemiş değişiklik' : ''}`);
  }

  // --- Sürükleyerek sıralama ------------------------------------------------
  let dragTab = null;
  strip.addEventListener('dragstart', (event) => {
    const el = event.target.closest?.('.nw-tab');
    dragTab = tabs.find((t) => t.el === el) || null;
    if (!dragTab) return;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', dragTab.path ? `[[${ws.index.linkTextFor(dragTab.path, '')}]]` : '');
    el.classList.add('is-dragging');
  });
  strip.addEventListener('dragover', (event) => {
    if (!dragTab) return;
    event.preventDefault();
    const over = event.target.closest?.('.nw-tab');
    if (!over || over === dragTab.el) return;
    const r = over.getBoundingClientRect();
    const after = event.clientX > r.left + r.width / 2;
    strip.insertBefore(dragTab.el, after ? over.nextSibling : over);
  });
  strip.addEventListener('drop', (event) => {
    if (dragTab) event.preventDefault();
  });
  strip.addEventListener('dragend', () => {
    if (!dragTab) return;
    dragTab.el.classList.remove('is-dragging');
    const order = [...strip.querySelectorAll('.nw-tab')];
    tabs.sort((a, b) => order.indexOf(a.el) - order.indexOf(b.el));
    dragTab = null;
    ws.persistTabs();
  });

  // Klavye: şeritte ←/→ sekmeler arasında, Delete kapatır
  strip.addEventListener('keydown', (event) => {
    const i = tabs.findIndex((t) => t.el === document.activeElement);
    if (i === -1) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const next = tabs[(i + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
      api.activate(next);
      next.el.focus();
    } else if (event.key === 'Delete') {
      event.preventDefault();
      api.close(tabs[i]);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      api.activeView()?.focus();
    }
  });

  // --- Bölme içeriği ----------------------------------------------------------
  async function ensureView(tab) {
    if (tab.view) return tab.view;
    tab.pane.replaceChildren();
    const view = await ws.createView(tab.pane);
    tab.view = view;
    tab.unsubs = [
      view.onDirty?.((d) => {
        tab.dirty = Boolean(d);
        updateTabLabel(tab);
        if (tab === active) ws.onActiveStatus(tab);
      }),
      view.onStats?.((s) => {
        if (tab === active) ws.onActiveStats(s);
      }),
      view.onOutline?.((o) => {
        if (tab === active) ws.onActiveOutline(o);
      }),
      // Editör şeridindeki "Kaydetmeden kapat" (discard tamamlandı) → sekme kaydetmeden kapanır
      (view.onRequestClose || view.onClose)?.call(view, () => {
        tab.discarded = true;
        tab.dirty = false;
        api.close(tab, { save: false });
      }),
    ].filter((f) => typeof f === 'function');
    view.setMode?.(tab.mode || ws.settings.values.defaultMode || 'source');
    return view;
  }

  function dropView(tab) {
    if (!tab.view) return;
    tab.unsubs?.forEach((f) => f());
    tab.unsubs = [];
    const view = tab.view;
    tab.view = null;
    try {
      Promise.resolve(view.destroy()).then((res) => {
        if (res && res.ok === false) {
          ws.toast(res.savedAs ? `“${basename(tab.path || '')}” kaydedilemedi; içerik ${res.savedAs} olarak saklandı.` : `“${basename(tab.path || '')}” kaydedilemedi.`, 'error');
        }
      }).catch((err) => console.warn(err));
    } catch (err) {
      console.warn(err);
    }
  }

  async function renderNonNote(tab) {
    dropView(tab);
    const { path } = tab;
    if (tab.kind === 'image') {
      let src = '';
      try {
        src = await ws.vault.fileUrl(path);
      } catch {
        src = '';
      }
      tab.pane.replaceChildren(h('div', { class: 'nw-media' }, [
        typeof src === 'string' && src ? h('img', { attrs: { src, alt: basename(path) } }) : h('p', { class: 'nw-empty', text: 'Görsel yüklenemedi.' }),
        h('p', { class: 'nw-media__cap', text: path }),
      ]));
    } else if (tab.kind === 'canvas') {
      let summary = 'Canvas dosyaları bu sürümde düzenlenemez.';
      try {
        const res = unwrap(await ws.vault.read(path));
        const data = JSON.parse(res.content || '{}');
        const nodes = Array.isArray(data.nodes) ? data.nodes : [];
        const files = nodes.filter((n) => n.type === 'file' && n.file).map((n) => n.file);
        const texts = nodes.filter((n) => n.type === 'text' && n.text).map((n) => n.text.split('\n')[0]);
        tab.pane.replaceChildren(h('div', { class: 'nw-unsupported' }, [
          h('p', { class: 'nw-unsupported__title', text: `${basename(path)} · salt okunur önizleme` }),
          h('p', { class: 'nw-empty', text: `${nodes.length} kart, ${Array.isArray(data.edges) ? data.edges.length : 0} bağ. ${summary}` }),
          files.length ? h('ul', { class: 'nw-unsupported__list' }, files.slice(0, 80).map((f) => h('li', {}, [h('button', {
            class: 'nw-link-row', attrs: { type: 'button' }, on: { click: () => ws.openNote(f) },
          }, [h('span', { text: f })])]))) : null,
          texts.length ? h('ul', { class: 'nw-unsupported__list' }, texts.slice(0, 40).map((t) => h('li', { text: t }))) : null,
        ]));
        return;
      } catch {
        summary = 'Canvas okunamadı.';
      }
      tab.pane.replaceChildren(h('div', { class: 'nw-unsupported' }, [h('p', { class: 'nw-empty', text: summary })]));
    } else {
      tab.pane.replaceChildren(h('div', { class: 'nw-unsupported' }, [
        h('p', { class: 'nw-unsupported__title', text: basename(path) }),
        h('p', { class: 'nw-empty', text: 'Bu dosya türü uygulamada açılamıyor.' }),
        h('button', { class: 'nw-btn nw-btn--ghost', text: 'Dosya yöneticisinde göster', attrs: { type: 'button' }, on: { click: () => ws.showInFolder(path) } }),
      ]));
    }
  }

  const isDirtyTab = (tab) => Boolean(tab.view && (tab.dirty || tab.view.isDirty?.()));

  /**
   * Sekmeye yolu yükler (geçmişe eklemeden). Başarıda true.
   * Kirli görünüm kaydedilemezse ya da görünüm belgeyi değiştirmezse (open → false) sekme
   * olduğu gibi kalır ve false döner: kaydedilmemiş metin hiçbir zaman sessizce atılmaz.
   */
  async function load(tab, path, opts = {}) {
    if (isDirtyTab(tab) && tab.path !== path) {
      let ok;
      try {
        ok = await tab.view.save();
      } catch {
        ok = false;
      }
      if (ok === false || isDirtyTab(tab)) return false;
    }
    tab.loadSeq = (tab.loadSeq || 0) + 1;
    const seq = tab.loadSeq;
    const kind = kindOf(path);
    if (kind === 'note') {
      const fresh = !tab.view;
      const view = await ensureView(tab);
      if (seq !== tab.loadSeq) return false; // bu arada başka yere gidildi
      let res;
      try {
        res = await view.open(path, { line: toZero(opts.line), heading: opts.heading });
      } catch (err) {
        console.warn('Not açılamadı:', path, err);
        res = false;
      }
      if (res === false && !fresh) return false; // görünüm eski belgede kaldı
      tab.path = path;
      tab.kind = kind;
      tab.dirty = Boolean(view.isDirty?.());
      updateTabLabel(tab);
      if (tab === active) {
        ws.onActiveChanged(tab);
        if (opts.focus !== false) view.focus();
      }
    } else {
      if (isDirtyTab(tab)) return false;
      tab.path = path;
      tab.kind = kind;
      tab.dirty = false;
      updateTabLabel(tab);
      await renderNonNote(tab);
      if (tab === active) ws.onActiveChanged(tab);
    }
    return true;
  }

  function pushHistory(tab, path) {
    tab.history = tab.history.slice(0, tab.hi + 1);
    if (tab.history[tab.history.length - 1] !== path) tab.history.push(path);
    if (tab.history.length > HISTORY_MAX) tab.history.shift();
    tab.hi = tab.history.length - 1;
  }

  /** Kaydedilemeyen sekme için karar: 'retry' | 'discard' | null (vazgeç). */
  async function askUnsaved(tab, verb) {
    const name = basename(tab.path || '');
    return modal({
      title: `“${name}” kaydedilemedi`,
      message: `Bu sekmede diske yazılamayan değişiklikler var (çakışma, izin ya da silinmiş dosya). ${verb} önce ne yapılsın? “Kaydetmeden kapat” seçilirse metin son çare olarak kurtarma alanına bırakılır.`,
      buttons: [
        { label: 'Vazgeç', value: null },
        { label: 'Kaydetmeden kapat', value: 'discard', kind: 'danger' },
        { label: 'Kaydetmeyi yeniden dene', value: 'retry', kind: 'primary' },
      ],
    });
  }

  /** Görünümü kaydetmeye çalışır; olmazsa kullanıcıya sorar. true = sekme bırakılabilir. */
  async function settle(tab, verb) {
    for (;;) {
      if (!isDirtyTab(tab)) return true;
      let ok;
      try {
        ok = await tab.view.save();
      } catch {
        ok = false;
      }
      if (ok !== false && !isDirtyTab(tab)) return true;
      await api.activate(tab);
      const choice = await askUnsaved(tab, verb);
      if (choice === 'retry') continue;
      if (choice === 'discard') {
        try {
          await tab.view.discard?.();
        } catch (err) {
          console.warn(err);
        }
        tab.discarded = true;
        tab.dirty = false;
        return true;
      }
      return false;
    }
  }

  function create(path) {
    seq += 1;
    const tab = { id: seq, path, kind: kindOf(path || ''), view: null, history: [], hi: -1, dirty: false, mode: null, unsubs: [] };
    tab.pane = h('div', { class: 'nw-pane', attrs: { role: 'tabpanel', id: `nw-pane-${tab.id}`, 'aria-labelledby': `nw-tab-${tab.id}`, hidden: true } });
    panes.append(tab.pane);
    strip.append(tabEl(tab));
    tabs.push(tab);
    updateTabLabel(tab);
    return tab;
  }

  function show(tab) {
    if (active === tab) return;
    if (active && active.view && active.dirty) active.view.save();
    for (const t of tabs) {
      const on = t === tab;
      t.pane.hidden = !on;
      t.el.classList.toggle('is-active', on);
      t.el.setAttribute('aria-selected', String(on));
      t.el.tabIndex = on ? 0 : -1;
    }
    active = tab;
    emptyPane.hidden = Boolean(tab);
    tab?.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  async function go(dir) {
    const tab = active;
    if (!tab) return false;
    const target = tab.hi + dir;
    if (target < 0 || target >= tab.history.length) return false;
    const ok = await load(tab, tab.history[target]);
    if (ok) tab.hi = target;
    else ws.toast(`“${basename(tab.path || '')}” kaydedilemedi; gezinme iptal edildi, değişiklikler korunuyor.`, 'warn');
    ws.onActiveChanged(tab);
    ws.persistTabs();
    return ok;
  }

  const api = {
    list: () => tabs,
    active: () => active,
    activeView: () => active?.view || null,
    activePath: () => active?.path || null,

    /**
     * Yolu açar. Aynı yol açık bir sekmedeyse ona geçer (yeni sekme istenmediyse).
     */
    async open(path, opts = {}) {
      let tab = null;
      const existing = tabs.find((t) => t.path === path);
      if (existing && !opts.newTab) {
        show(existing);
        if (!existing.view && existing.kind === 'note') await load(existing, path, opts);
        else if (opts.heading) existing.view?.scrollToHeading(opts.heading);
        else if (opts.line) existing.view?.scrollToHeading(toZero(opts.line));
        ws.onActiveChanged(existing);
        if (opts.focus !== false) existing.view?.focus();
        ws.persistTabs();
        return existing;
      }
      tab = opts.newTab || !active ? create(path) : active;
      show(tab);
      let ok = await load(tab, path, opts);
      if (!ok && tab.path !== path) {
        // Kaydedilemeyen metin korunur: hedef yeni sekmede açılır.
        ws.toast(`“${basename(tab.path || '')}” kaydedilemedi; değişiklikler korunarak hedef yeni sekmede açıldı.`, 'warn');
        tab = create(path);
        show(tab);
        ok = await load(tab, path, opts);
      }
      if (ok) pushHistory(tab, path);
      ws.persistTabs();
      return tab;
    },

    /** Kayıtlı oturumdan sekme kurar (görünüm tembel: yalnız etkin olan yüklenir). */
    restore(paths, activeIndex) {
      for (const p of paths) {
        const t = create(p);
        t.history = [p];
        t.hi = 0;
      }
      const target = tabs[Math.min(Math.max(0, activeIndex || 0), tabs.length - 1)];
      if (target) {
        show(target);
        return load(target, target.path, { focus: false });
      }
      return Promise.resolve();
    },

    async activate(tab) {
      if (!tab || tab === active) return;
      show(tab);
      if (!tab.view && tab.kind === 'note') await load(tab, tab.path, {});
      else if (tab.kind !== 'note' && !tab.pane.firstChild) await renderNonNote(tab);
      ws.onActiveChanged(tab);
      ws.persistTabs();
    },

    async close(tab = active, { save = true } = {}) {
      if (!tab) return;
      if (save && !(await settle(tab, 'Sekmeyi kapatmadan'))) return false;
      const i = tabs.indexOf(tab);
      if (i === -1) return;
      dropView(tab);
      tab.pane.remove();
      tab.el.remove();
      tabs.splice(i, 1);
      if (active === tab) {
        active = null;
        const next = tabs[i] || tabs[i - 1] || null;
        if (next) await api.activate(next);
        else {
          show(null);
          ws.onActiveChanged(null);
        }
      }
      ws.persistTabs();
      return true;
    },

    async back() {
      return go(-1);
    },
    async forward() {
      return go(1);
    },
    canBack: () => Boolean(active && active.hi > 0),
    canForward: () => Boolean(active && active.hi < active.history.length - 1),

    cycle(dir) {
      if (tabs.length < 2 || !active) return;
      const i = tabs.indexOf(active);
      api.activate(tabs[(i + dir + tabs.length) % tabs.length]);
    },

    setMode(mode) {
      if (!active?.view) return;
      active.mode = mode;
      active.view.setMode(mode);
      ws.onActiveStatus(active);
    },

    /** Dosya/klasör yeniden adlandırıldı: sekme yolları ve geçmişleri güncellenir. */
    renamePath(from, to) {
      const map = (p) => (p === from ? to : p && p.startsWith(`${from}/`) ? to + p.slice(from.length) : p);
      for (const t of tabs) {
        const next = map(t.path);
        t.history = t.history.map(map);
        if (next !== t.path) {
          t.path = next;
          t.view?.rename(next);
          updateTabLabel(t);
        }
      }
      if (active) ws.onActiveChanged(active);
      ws.persistTabs();
    },

    /** Silinen yolun sekmelerini kaydetmeden kapatır. */
    async closePath(path) {
      for (const t of [...tabs]) {
        if (t.path === path || (t.path && t.path.startsWith(`${path}/`))) {
          try {
            await t.view?.discard?.();
          } catch (err) {
            console.warn(err);
          }
          await api.close(t, { save: false });
        }
      }
    },

    tabsFor: (path) => tabs.filter((t) => t.path === path),
    isDirty: isDirtyTab,
    /** Uygulama/çalışma alanı kapanışı: her kirli sekme için kaydet ya da kullanıcıya sor. */
    async settleAll(verb = 'Kapatmadan') {
      for (const t of [...tabs]) if (!(await settle(t, verb))) return false;
      return true;
    },

    async saveAll() {
      const results = await Promise.all(tabs.filter(isDirtyTab).map((t) => t.view.save()));
      return results.every((r) => r !== false) && !tabs.some(isDirtyTab);
    },
    anyDirty: () => tabs.some((t) => t.dirty),

    destroy() {
      for (const t of tabs) dropView(t);
      tabs.length = 0;
      active = null;
    },
  };
  return api;
}
