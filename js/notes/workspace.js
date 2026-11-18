// Not çalışma alanı: Obsidian yerleşimi (sol kenar çubuğu, sekmeli editör, sağ kenar çubuğu,
// durum çubuğu), dosya işlemleri, komutlar ve editör bağlamı (ctx).
import { h } from '../ui/dom.js';
import { icon } from './shell/icons.js';
import { getBridge } from './core/bridge.js';
import { createSettingsStore } from './core/settings.js';
import { createVaultIndex } from './core/vault-index.js';
import {
  basename, debounce, dirname, errorText, fold, fuzzyScore, isMd, joinPath, noteName, safeName, stripMd, unwrap,
} from './core/util.js';
import { setDialogHost, confirmDialog, promptDialog, modal, toast } from './shell/dialogs.js';
import { closeMenu } from './shell/menu.js';
import { createTabs } from './shell/tabs.js';
import { createStatusBar } from './shell/statusbar.js';
import { createFallbackView } from './shell/fallback-view.js';
import { createFileTree } from './panels/file-tree.js';
import { createSearchPanel } from './panels/search.js';
import { createTagsPanel } from './panels/tags.js';
import { createBookmarksPanel } from './panels/bookmarks.js';
import { createBacklinksPanel, createOutgoingPanel } from './panels/links.js';
import { createOutlinePanel } from './panels/outline.js';
import { createCommandRegistry, keyLabel, matches } from './commands/registry.js';
import { openPicker } from './commands/picker.js';
import { createNoteOps, noteSearch, templatesOf, validateNoteName } from './commands/note-ops.js';
import { openRecovery } from './commands/recovery.js';
import { openSettings } from './commands/settings-dialog.js';

const EDITOR_URL = './editor/index.js';
const MODES = ['source', 'reading', 'split'];
const LEFT_W = [180, 480, 260];
const RIGHT_W = [200, 520, 280];
const NARROW_RIGHT = '(max-width: 1100px)';
const NARROW_LEFT = '(max-width: 760px)';
const RECENT_MAX = 30;

let editorModule = null;
let editorWarned = false;

async function loadEditor() {
  if (editorModule !== null) return editorModule;
  try {
    const mod = await import(EDITOR_URL);
    editorModule = typeof mod.createNoteView === 'function' ? mod : false;
    if (!editorModule) throw new Error('createNoteView yok');
  } catch (err) {
    editorModule = false;
    if (!editorWarned) {
      editorWarned = true;
      console.warn('Editör yüklenemedi, yedek düz metin görünümü kullanılıyor:', err?.message || err);
    }
  }
  return editorModule;
}

/**
 * @param {HTMLElement} host
 * @param {{ onToggle?: Function, onShowInGalaxy?: Function, onLowPower?: Function, refreshGraph?: Function }} hooks
 */
export async function createWorkspace(host, hooks) {
  const root = h('section', { class: 'nw', attrs: { 'aria-label': 'Not çalışma alanı', tabindex: '-1' } });
  const loading = h('div', { class: 'nw-loading', attrs: { role: 'status' } }, [h('p', { text: 'Kasa dizini kuruluyor…' })]);
  root.append(loading);
  host.append(root);
  setDialogHost(root);

  const bridge = await getBridge();
  const settings = await createSettingsStore(bridge);
  const index = createVaultIndex(bridge);
  const cleanups = [];
  let session = { ...(settings.values.workspace || {}) };

  const ws = {
    root,
    bridge,
    vault: bridge.vault,
    index,
    settings,
    get session() {
      return session;
    },
    hooks,
  };

  ws.saveSession = (patch) => {
    session = { ...session, ...patch };
    settings.set({ workspace: session }, { quiet: true });
  };
  ws.toast = (text, kind) => toast(text, { kind });
  ws.copyText = async (text, done) => {
    try {
      await navigator.clipboard.writeText(text);
      ws.toast(done || 'Kopyalandı.');
    } catch {
      ws.toast('Panoya yazılamadı.', 'warn');
    }
  };
  ws.showInFolder = async (path) => {
    try {
      unwrap(await bridge.vault.showInFolder(path));
      if (bridge.mock) ws.toast('Tarayıcı kipinde dosya yöneticisi yok.', 'warn');
    } catch (err) {
      ws.toast(errorText(err), 'error');
    }
  };

  // --- Dizin kurulumu ---------------------------------------------------------
  const t0 = performance.now();
  try {
    await index.build();
  } catch (err) {
    loading.replaceChildren(
      h('p', { text: `Kasa okunamadı: ${errorText(err)}` }),
      h('button', { class: 'nw-btn nw-btn--ghost', text: 'Galaksiye dön', attrs: { type: 'button' }, on: { click: () => root.remove() } }),
    );
    throw err;
  }
  console.info(`[notlar] dizin: ${index.stats.notes} not, ${index.stats.files} öğe, ${index.stats.buildMs} ms (toplam ${Math.round(performance.now() - t0)} ms)${bridge.mock ? ' · sahte kasa' : ''}`);

  // --- Komutlar ve editör bağlamı --------------------------------------------
  const commands = createCommandRegistry();
  ws.commands = commands;

  const ctx = {
    vault: bridge.vault,
    notes: () => index.noteList(),
    resolveLink: (target, fromPath) => index.resolveLink(target, fromPath),
    linkTextFor: (path, fromPath) => index.linkTextFor(path, fromPath),
    backlinks: (path) => index.backlinks(path),
    tags: () => index.tags(),
    openNote: (target, o) => ws.openNote(target, o),
    templates: () => templatesOf(ws),
    settings: settings.values,
    onSettings: (cb) => settings.onChange(cb),
    registerCommand: (cmd) => commands.register(cmd),
    isReadOnly: (path) => index.isReadOnly(path),
    fileUrl: (path) => bridge.vault.fileUrl(path),
    resolveFile: (target, fromPath) => {
      const p = index.resolveLink(target, fromPath);
      return p && !index.isDir(p) ? p : null;
    },
    searchTag: (tag) => {
      showPanel('left', 'tags', true);
      tagsPanel.focus(String(tag || '').replace(/^#/, ''));
    },
  };
  ws.ctx = ctx;

  ws.createView = async (pane) => {
    const mod = await loadEditor();
    if (mod) {
      try {
        return mod.createNoteView(pane, ctx);
      } catch (err) {
        console.warn('Editör görünümü kurulamadı, yedek görünüm kullanılıyor:', err);
      }
    }
    return createFallbackView(pane, ctx);
  };

  // --- Yerleşim ---------------------------------------------------------------
  const iconBtn = (name, label, onClick, extra = {}) => h('button', {
    class: 'nw-icon-btn',
    attrs: { type: 'button', 'aria-label': label, title: label, ...extra },
    on: { click: onClick },
  }, [icon(name)]);

  const galaxyBtn = h('button', {
    class: 'nw-galaxy-btn',
    attrs: { type: 'button', title: 'Galaksiye dön (Esc)' },
    on: { click: () => ws.close() },
  }, [icon('back', 1.6), h('span', { text: 'Galaksi' })]);
  const backBtn = iconBtn('back', 'Geri (Alt+←)', () => ws.tabs.back());
  const fwdBtn = iconBtn('forward', 'İleri (Alt+→)', () => ws.tabs.forward());
  const leftToggle = iconBtn('sidebarLeft', 'Sol kenar çubuğu', () => toggleSide('left'), { 'aria-pressed': 'true' });
  const rightToggle = iconBtn('sidebarRight', 'Sağ kenar çubuğu', () => toggleSide('right'), { 'aria-pressed': 'true' });
  const crumb = h('p', { class: 'nw-crumb', attrs: { 'aria-live': 'polite' } });
  const top = h('header', { class: 'nw-top' }, [
    galaxyBtn,
    h('div', { class: 'nw-top__nav' }, [leftToggle, backBtn, fwdBtn]),
    crumb,
    h('div', { class: 'nw-top__tools' }, [
      iconBtn('search', 'Hızlı geçiş (Ctrl+O)', () => commands.run('notes:quick-switcher')),
      iconBtn('command', 'Komut paleti (Ctrl+P)', () => commands.run('notes:command-palette')),
      iconBtn('settings', 'Ayarlar', () => commands.run('notes:settings')),
      rightToggle,
    ]),
  ]);

  const leftRail = h('div', { class: 'nw-rail', attrs: { role: 'tablist', 'aria-label': 'Sol paneller', 'aria-orientation': 'horizontal' } });
  const leftBody = h('div', { class: 'nw-side__body' });
  const left = h('aside', { class: 'nw-side nw-side--left', attrs: { 'aria-label': 'Sol kenar çubuğu' } }, [leftRail, leftBody]);
  const rightRail = h('div', { class: 'nw-rail', attrs: { role: 'tablist', 'aria-label': 'Sağ paneller' } });
  const rightBody = h('div', { class: 'nw-side__body' });
  const showGalaxyBtn = h('button', {
    class: 'nw-btn nw-btn--ghost nw-side__foot',
    attrs: { type: 'button' },
    on: { click: () => commands.run('notes:show-in-galaxy') },
  }, [icon('galaxy'), h('span', { text: 'Galakside göster' })]);
  const right = h('aside', { class: 'nw-side nw-side--right', attrs: { 'aria-label': 'Sağ kenar çubuğu' } }, [rightRail, rightBody, showGalaxyBtn]);

  const strip = h('div', { class: 'nw-tabs scroll-thin', attrs: { role: 'tablist', 'aria-label': 'Açık notlar' } });
  const panes = h('div', { class: 'nw-panes' });
  const main = h('main', { class: 'nw-main' }, [strip, panes]);
  const leftSep = h('div', { class: 'nw-sep', attrs: { role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Sol kenar çubuğu genişliği', tabindex: '0' } });
  const rightSep = h('div', { class: 'nw-sep', attrs: { role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Sağ kenar çubuğu genişliği', tabindex: '0' } });
  const body = h('div', { class: 'nw-body' }, [left, leftSep, main, rightSep, right]);
  const status = createStatusBar(main, {
    onModeClick: () => commands.run('notes:cycle-mode'),
    onBacklinksClick: () => showPanel('right', 'backlinks', true),
  });
  loading.remove();
  root.append(top, body);

  // --- Paneller -----------------------------------------------------------------
  const sides = {
    left: { el: left, rail: leftRail, body: leftBody, panels: new Map(), current: null, open: session.leftOpen !== false, peek: false },
    right: { el: right, rail: rightRail, body: rightBody, panels: new Map(), current: null, open: session.rightOpen !== false, peek: false },
  };

  function addPanel(side, key, label, iconName, panel) {
    const s = sides[side];
    const btn = h('button', {
      class: 'nw-rail__btn',
      attrs: { type: 'button', role: 'tab', 'aria-selected': 'false', 'aria-label': label, title: label, tabindex: '-1' },
      on: { click: () => showPanel(side, key) },
    }, [icon(iconName)]);
    s.rail.append(btn);
    panel.el.hidden = true;
    s.panels.set(key, { btn, panel });
  }

  function showPanel(side, key, reveal = false) {
    const s = sides[side];
    if (!s.panels.has(key)) return;
    s.current = key;
    for (const [k, { btn, panel }] of s.panels) {
      const on = k === key;
      btn.setAttribute('aria-selected', String(on));
      btn.tabIndex = on ? 0 : -1;
      panel.el.hidden = !on;
      panel.setVisible?.(on && isSideVisible(side));
    }
    if (reveal && !isSideVisible(side)) toggleSide(side);
    ws.saveSession({ [`${side}Panel`]: key });
  }

  for (const s of Object.values(sides)) {
    s.rail.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      const btns = [...s.rail.querySelectorAll('.nw-rail__btn')];
      const i = btns.indexOf(document.activeElement);
      if (i === -1) return;
      event.preventDefault();
      const next = btns[(i + (event.key === 'ArrowRight' ? 1 : -1) + btns.length) % btns.length];
      next.click();
      next.focus();
    });
  }

  const narrow = { left: matchMedia(NARROW_LEFT), right: matchMedia(NARROW_RIGHT) };
  const isSideVisible = (side) => (narrow[side].matches ? sides[side].peek : sides[side].open);

  function applySides() {
    for (const side of ['left', 'right']) {
      const s = sides[side];
      const vis = isSideVisible(side);
      root.classList.toggle(`no-${side}`, !vis);
      root.classList.toggle(`peek-${side}`, narrow[side].matches && s.peek);
      s.el.toggleAttribute('inert', !vis);
      (side === 'left' ? leftToggle : rightToggle).setAttribute('aria-pressed', String(vis));
      const cur = s.panels.get(s.current);
      cur?.panel.setVisible?.(vis);
    }
  }

  function toggleSide(side) {
    const s = sides[side];
    if (narrow[side].matches) {
      s.peek = !s.peek;
      if (s.peek) {
        const other = side === 'left' ? 'right' : 'left';
        if (narrow[other].matches) sides[other].peek = false;
      }
    } else {
      s.open = !s.open;
      ws.saveSession({ [`${side}Open`]: s.open });
    }
    applySides();
  }
  for (const side of ['left', 'right']) {
    const fn = () => {
      sides[side].peek = false;
      applySides();
    };
    narrow[side].addEventListener('change', fn);
    cleanups.push(() => narrow[side].removeEventListener('change', fn));
  }

  // Genişlik ayarı (sürükle ya da ok tuşları)
  const widths = {
    left: clampW(session.leftW ?? LEFT_W[2], LEFT_W),
    right: clampW(session.rightW ?? RIGHT_W[2], RIGHT_W),
  };
  function clampW(v, [min, max]) {
    return Math.round(Math.min(max, Math.max(min, Number(v) || min)));
  }
  function applyWidths() {
    root.style.setProperty('--nw-left-w', `${widths.left}px`);
    root.style.setProperty('--nw-right-w', `${widths.right}px`);
    leftSep.setAttribute('aria-valuenow', String(widths.left));
    rightSep.setAttribute('aria-valuenow', String(widths.right));
  }
  const saveWidths = debounce(() => ws.saveSession({ leftW: widths.left, rightW: widths.right }), 300);
  function wireSep(sep, side) {
    const range = side === 'left' ? LEFT_W : RIGHT_W;
    sep.setAttribute('aria-valuemin', String(range[0]));
    sep.setAttribute('aria-valuemax', String(range[1]));
    sep.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      sep.setPointerCapture(event.pointerId);
      const startX = event.clientX;
      const startW = widths[side];
      root.classList.add('is-resizing');
      const move = (e) => {
        const dx = e.clientX - startX;
        widths[side] = clampW(side === 'left' ? startW + dx : startW - dx, range);
        applyWidths();
      };
      const up = () => {
        sep.removeEventListener('pointermove', move);
        sep.removeEventListener('pointerup', up);
        sep.removeEventListener('pointercancel', up);
        root.classList.remove('is-resizing');
        saveWidths();
      };
      sep.addEventListener('pointermove', move);
      sep.addEventListener('pointerup', up);
      sep.addEventListener('pointercancel', up);
    });
    sep.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const dir = event.key === 'ArrowRight' ? 1 : -1;
      widths[side] = clampW(widths[side] + (side === 'left' ? dir : -dir) * 16, range);
      applyWidths();
      saveWidths();
    });
    sep.addEventListener('dblclick', () => {
      widths[side] = range[2];
      applyWidths();
      saveWidths();
    });
  }
  wireSep(leftSep, 'left');
  wireSep(rightSep, 'right');
  applyWidths();

  // --- Sekmeler ----------------------------------------------------------------
  const tabs = createTabs({ strip, panes, ws });
  ws.tabs = tabs;
  ws.activePath = () => tabs.activePath();

  const persistTabs = debounce(() => {
    const list = tabs.list();
    ws.saveSession({
      tabs: list.map((t) => t.path).filter(Boolean),
      active: Math.max(0, list.indexOf(tabs.active())),
    });
  }, 300);
  ws.persistTabs = persistTabs;

  ws.confirmDiscard = (path) => confirmDialog({
    title: 'Kaydedilemedi',
    message: `“${noteName(path)}” kaydedilemedi. Değişiklikler atılarak sekme kapatılsın mı?`,
    okText: 'Değişiklikleri at',
    danger: true,
  });

  // --- Yer imleri -------------------------------------------------------------
  const bookmarkListeners = new Set();
  ws.bookmarks = () => (Array.isArray(settings.values.bookmarks) ? settings.values.bookmarks : []);
  ws.isBookmarked = (path) => ws.bookmarks().includes(path);
  ws.onBookmarks = (cb) => {
    bookmarkListeners.add(cb);
    return () => bookmarkListeners.delete(cb);
  };
  const setBookmarks = (list) => {
    settings.set({ bookmarks: list }, { quiet: true });
    bookmarkListeners.forEach((fn) => fn());
  };
  ws.toggleBookmark = (path = tabs.activePath()) => {
    if (!path) return;
    const list = ws.bookmarks();
    if (list.includes(path)) {
      setBookmarks(list.filter((p) => p !== path));
      ws.toast(`Yer iminden kaldırıldı: ${noteName(path)}`);
    } else {
      setBookmarks([...list, path]);
      ws.toast(`Yer imi eklendi: ${noteName(path)}`);
    }
  };
  function renameBookmarks(from, to) {
    const list = ws.bookmarks();
    const next = list.map((p) => (p === from ? to : p.startsWith(`${from}/`) ? to + p.slice(from.length) : p));
    if (next.some((p, i) => p !== list[i])) setBookmarks(next);
  }

  // --- Panelleri kur ---------------------------------------------------------
  const tree = createFileTree(leftBody, ws);
  const search = createSearchPanel(leftBody, ws);
  const tagsPanel = createTagsPanel(leftBody, ws);
  const bookmarksPanel = createBookmarksPanel(leftBody, ws);
  addPanel('left', 'files', 'Dosyalar', 'files', tree);
  addPanel('left', 'search', 'Arama (Ctrl+Shift+F)', 'search', search);
  addPanel('left', 'tags', 'Etiketler', 'tag', tagsPanel);
  addPanel('left', 'bookmarks', 'Yer imleri', 'bookmark', bookmarksPanel);

  const backlinksPanel = createBacklinksPanel(rightBody, ws);
  const outgoingPanel = createOutgoingPanel(rightBody, ws);
  const outlinePanel = createOutlinePanel(rightBody, ws);
  addPanel('right', 'backlinks', 'Geri bağlantılar', 'backlink', backlinksPanel);
  addPanel('right', 'outgoing', 'Giden bağlantılar', 'link', outgoingPanel);
  addPanel('right', 'outline', 'Ana hat', 'outline', outlinePanel);

  showPanel('left', sides.left.panels.has(session.leftPanel) ? session.leftPanel : 'files');
  showPanel('right', sides.right.panels.has(session.rightPanel) ? session.rightPanel : 'backlinks');
  applySides();

  // --- Etkin sekme bildirimleri ----------------------------------------------
  function saveState(tab) {
    if (!tab || !tab.path) return null;
    if (tab.view?.readOnly || index.isReadOnly(tab.path)) return 'readonly';
    if (tab.kind !== 'note') return null;
    return tab.dirty ? 'dirty' : 'saved';
  }
  const updateBacklinkCount = debounce(() => {
    const p = tabs.activePath();
    status.setBacklinks(p && isMd(p) ? new Set(index.backlinks(p).map((b) => b.path)).size : null);
  }, 150);

  ws.onActiveChanged = (tab) => {
    const path = tab?.path || null;
    crumb.textContent = path ? stripMd(path).split('/').join(' / ') : '';
    crumb.title = path || '';
    tree.setActive(path);
    backlinksPanel.setPath(path && isMd(path) ? path : null);
    outgoingPanel.setPath(path && isMd(path) ? path : null);
    const view = tab?.view;
    outlinePanel.setItems(view?.outline?.() || []);
    if (!tab) status.clear();
    status.setStats(view?.stats?.() || null);
    status.setSave(saveState(tab));
    status.setMode(view ? view.mode || 'source' : null);
    updateBacklinkCount();
    backBtn.disabled = !tabs.canBack();
    fwdBtn.disabled = !tabs.canForward();
    showGalaxyBtn.disabled = !(path && isMd(path));
    if (path) recordRecent(path);
  };
  ws.onActiveStatus = (tab) => {
    status.setSave(saveState(tab));
    status.setMode(tab?.view ? tab.view.mode || 'source' : null);
  };
  ws.onActiveStats = (s) => status.setStats(s);
  ws.onActiveOutline = (o) => outlinePanel.setItems(o);
  ws.scrollActiveTo = (line, text) => {
    const v = tabs.activeView();
    if (!v) return;
    v.scrollToHeading(Number.isFinite(line) ? line : text); // ana hat satırı görünümden gelir (0 tabanlı)
    v.focus();
  };

  function recordRecent(path) {
    const recent = (session.recent || []).filter((p) => p !== path);
    recent.unshift(path);
    ws.saveSession({ recent: recent.slice(0, RECENT_MAX) });
  }

  // --- Not açma ---------------------------------------------------------------
  ws.openNote = async (target, o = {}) => {
    if (!target) return null;
    let t = String(target).trim().replace(/^\[\[|\]\]$/g, '');
    let heading = o.heading;
    let path = index.findPath(t);
    if (!path) {
      const hash = t.indexOf('#');
      if (hash !== -1) {
        heading = heading || t.slice(hash + 1);
        t = t.slice(0, hash);
      }
      const pipe = t.indexOf('|');
      if (pipe !== -1) t = t.slice(0, pipe);
      path = index.findPath(t) || index.findPath(`${t}.md`) || index.resolveLink(t, tabs.activePath() || '');
    }
    if (!path) {
      if (!o.createIfMissing) {
        ws.toast(`Not bulunamadı: ${t}`, 'warn');
        return null;
      }
      path = await createFromLink(t);
      if (!path) return null;
    }
    if (index.isDir(path)) {
      showPanel('left', 'files', true);
      tree.reveal(path, { focus: true });
      return path;
    }
    await tabs.open(path, { newTab: Boolean(o.newTab), line: o.line, heading, focus: o.focus });
    return path;
  };

  async function createFromLink(t) {
    const clean = stripMd(t.trim());
    const folder = settings.values.newNoteFolder || '';
    const path = clean.includes('/')
      ? `${clean.split('/').map(safeName).filter(Boolean).join('/')}.md`
      : joinPath(folder, `${safeName(clean)}.md`);
    if (!safeName(basename(path).replace(/\.md$/, ''))) {
      ws.toast('Geçersiz not adı.', 'warn');
      return null;
    }
    if (index.isReadOnly(path)) {
      ws.toast('Bu konuma not oluşturulamaz (salt okunur).', 'warn');
      return null;
    }
    try {
      unwrap(await bridge.vault.create(path, ''));
    } catch (err) {
      if (err.code !== 'exists') {
        ws.toast(`Not oluşturulamadı: ${errorText(err)}`, 'error');
        return null;
      }
    }
    await index.refresh(path);
    return index.findPath(path) || path;
  }

  /** Uygulamanın kendi yazdığı dosya açık sekmedeyse görünümü yeniler. */
  ws.notifyWritten = (path) => {
    for (const t of tabs.tabsFor(path)) t.view?.externalChange({ type: 'change', path, own: false });
  };

  // --- Dosya işlemleri --------------------------------------------------------
  const writableDir = (dir) => !index.isReadOnly(joinPath(dir, 'x.md'));

  ws.newNote = async (dir = '', name) => {
    let folder = dir || settings.values.newNoteFolder || '';
    if (!writableDir(folder)) folder = '';
    const value = name || await promptDialog({
      title: 'Yeni not',
      label: folder ? `Klasör: ${folder}` : 'Klasör: kasa kökü',
      value: noteName(index.uniquePath(folder, 'Adsız', 'md')),
      okText: 'Oluştur',
      validate: validateNoteName,
      selectStem: false,
    });
    if (!value) return null;
    const path = joinPath(folder, `${safeName(value)}.md`);
    if (index.findPath(path)) {
      ws.toast('Bu adda bir not zaten var; açılıyor.', 'warn');
      return ws.openNote(path);
    }
    try {
      unwrap(await bridge.vault.create(path, ''));
    } catch (err) {
      ws.toast(`Not oluşturulamadı: ${errorText(err)}`, 'error');
      return null;
    }
    await index.refresh(path);
    tree.reveal(path);
    return ws.openNote(path, { newTab: true });
  };

  ws.newFolder = async (dir = '') => {
    const parent = writableDir(dir) ? dir : '';
    const value = await promptDialog({
      title: 'Yeni klasör',
      label: parent ? `Üst klasör: ${parent}` : 'Üst klasör: kasa kökü',
      value: basename(index.uniquePath(parent, 'Adsız klasör')),
      okText: 'Oluştur',
      validate: validateNoteName,
      selectStem: false,
    });
    if (!value) return null;
    const path = joinPath(parent, safeName(value));
    try {
      unwrap(await bridge.vault.mkdir(path));
    } catch (err) {
      ws.toast(`Klasör oluşturulamadı: ${errorText(err)}`, 'error');
      return null;
    }
    await index.refresh(path);
    showPanel('left', 'files', true);
    tree.reveal(path, { focus: true });
    return path;
  };

  /** Yeniden adlandırma/taşımadan etkilenecek bağlantı veren notlar. */
  function affectedLinkers(path) {
    const sources = new Set();
    if (index.isDir(path)) {
      const prefix = `${path}/`;
      for (const n of index.notes.values()) {
        if (!n.path.startsWith(prefix)) continue;
        for (const b of index.backlinks(n.path)) if (!b.path.startsWith(prefix)) sources.add(b.path);
      }
    } else if (isMd(path)) {
      for (const b of index.backlinks(path)) sources.add(b.path);
    }
    return sources;
  }

  async function doRename(from, to, verb) {
    if (from === to) return true;
    if (index.isReadOnly(from) || index.isReadOnly(to) || (index.isDir(from) && !writableDir(from))) {
      ws.toast('Salt okunur öğe değiştirilemez.', 'warn');
      return false;
    }
    const roInside = index.isDir(from) ? index.readOnlyInside(from) : [];
    if (roInside.length) {
      ws.toast(`“${basename(from)}” salt okunur öğeler içeriyor (${roInside.slice(0, 2).join(', ')}${roInside.length > 2 ? '…' : ''}); taşınamaz.`, 'warn');
      return false;
    }
    if (index.findPath(to) && from.toLowerCase() !== to.toLowerCase()) {
      ws.toast(`Hedefte aynı adda bir öğe var: ${to}`, 'warn');
      return false;
    }
    const linkers = affectedLinkers(from);
    let updateLinks = false;
    if (linkers.size) {
      const choice = await modal({
        title: `${verb} ve bağlantıları güncelle`,
        message: `“${basename(from)}” → “${to}”. ${linkers.size} notta bu öğeye verilen bağlantılar yeni ada göre güncellenecek. Değişen notların eski hâli dosya kurtarmaya kaydedilir.`,
        buttons: [
          { label: 'Vazgeç', value: null },
          { label: 'Bağlantıları güncellemeden', value: 'plain' },
          { label: `${linkers.size} notu güncelle`, value: 'update', kind: 'primary' },
        ],
      });
      if (!choice) return false;
      updateLinks = choice === 'update';
    }
    if (!(await tabs.saveAll())) {
      ws.toast('Kaydedilmemiş değişiklikler var; önce çakışmayı çöz.', 'warn');
      return false;
    }
    let res;
    try {
      res = unwrap(await bridge.vault.rename(from, to, { updateLinks }));
    } catch (err) {
      // Ön denetim reddi: hiçbir şey değişmedi; engelleyen dosyalar gösterilir. Dizin yine diskle eşitlenir.
      const blocked = err.result?.blocked || [];
      await index.refresh('');
      if (blocked.length) {
        await modal({
          title: `${verb} yapılamadı`,
          message: `${errorText(err)} Hiçbir dosya değiştirilmedi. Engelleyen ${blocked.length} dosya: ${blocked.slice(0, 8).join(', ')}${blocked.length > 8 ? ' …' : ''}`,
          buttons: [{ label: 'Tamam', value: true, kind: 'primary' }],
        });
      } else {
        ws.toast(`${verb} başarısız: ${errorText(err)}`, 'error');
      }
      return false;
    }
    const finalPath = res.path || to;
    tabs.renamePath(from, finalPath);
    renameBookmarks(from, finalPath);
    const recent = (session.recent || []).map((p) => (p === from ? finalPath : p.startsWith(`${from}/`) ? finalPath + p.slice(from.length) : p));
    ws.saveSession({ recent });
    for (const p of res.updatedFiles || []) ws.notifyWritten(p);
    await index.refresh('');
    tree.reveal(finalPath, { focus: document.activeElement?.closest?.('.ft') != null });
    const failed = Array.isArray(res.failedFiles) ? res.failedFiles : [];
    const skipped = Array.isArray(res.skippedFiles) ? res.skippedFiles : [];
    const skipText = skipped.length ? ` ${skipped.length} salt okunur dosya atlandı.` : '';
    if (failed.length) {
      // Taşıma yapıldı ama bazı notlardaki bağlantılar güncellenemedi: başarı sayılır, liste gösterilir.
      await modal({
        title: `${verb} tamamlandı, bazı bağlantılar güncellenemedi`,
        message: `“${basename(finalPath)}” yeni yerinde. ${res.updatedFiles?.length || 0} not güncellendi;${skipText} şu ${failed.length} notta eski bağlantı kaldı: ${failed.slice(0, 8).map((f) => `${f.path} (${errorText({ code: f.code })})`).join(', ')}${failed.length > 8 ? ' …' : ''}`,
        buttons: [{ label: 'Tamam', value: true, kind: 'primary' }],
      });
    } else if (res.updatedFiles?.length || skipped.length) {
      ws.toast(`${res.updatedFiles?.length || 0} notta bağlantı güncellendi.${skipText}`);
    }
    return true;
  }

  ws.renamePath = async (path, newName) => {
    const clean = safeName(newName.replace(/\.md$/i, '')) + (/\.md$/i.test(newName) ? '.md' : '');
    if (!clean || clean === '.md') {
      ws.toast('Geçersiz ad.', 'warn');
      return false;
    }
    return doRename(path, joinPath(dirname(path), clean), 'Yeniden adlandır');
  };

  ws.renamePrompt = async (path) => {
    if (!path) return;
    const md = isMd(path);
    const value = await promptDialog({
      title: 'Yeniden adlandır',
      label: 'Yeni ad',
      value: md ? noteName(path) : basename(path),
      okText: 'Yeniden adlandır',
      validate: validateNoteName,
      selectStem: !md,
    });
    if (value) await ws.renamePath(path, md ? `${value}.md` : value);
  };

  ws.movePath = (from, dir) => {
    if (dir && !writableDir(dir)) {
      ws.toast('Hedef klasör salt okunur.', 'warn');
      return Promise.resolve(false);
    }
    return doRename(from, joinPath(dir, basename(from)), 'Taşı');
  };

  ws.movePrompt = (path) => {
    if (!path) return;
    const dirs = [''];
    for (const e of index.entries.values()) {
      if (e.type === 'dir' && writableDir(e.path) && e.path !== path && !e.path.startsWith(`${path}/`)) dirs.push(e.path);
    }
    openPicker({
      host: root,
      label: 'Taşı',
      placeholder: `“${basename(path)}” nereye taşınsın?`,
      search: (q) => {
        const fq = fold(q.trim());
        return dirs
          .filter((d) => d !== dirname(path))
          .map((d) => ({ d, s: fq ? fuzzyScore(fq, fold(d || 'kök')) : -d.length }))
          .filter((x) => !fq || x.s >= 0)
          .sort((a, b) => b.s - a.s)
          .map(({ d }) => ({ title: d || '/ (kasa kökü)', value: d }));
      },
      onChoose: (dir) => ws.movePath(path, dir),
    });
  };

  ws.duplicatePath = async (path) => {
    try {
      const res = unwrap(await bridge.vault.duplicate(path));
      await index.refresh(res.path);
      tree.reveal(res.path);
      ws.toast(`Çoğaltıldı: ${basename(res.path)}`);
      return res.path;
    } catch (err) {
      ws.toast(`Çoğaltılamadı: ${errorText(err)}`, 'error');
      return null;
    }
  };

  ws.trashPath = async (path) => {
    if (!path) return false;
    const isDir = index.isDir(path);
    if (index.isReadOnly(path) || (isDir && !writableDir(path))) {
      ws.toast('Salt okunur öğe silinemez.', 'warn');
      return false;
    }
    if (isDir && index.readOnlyInside(path).length) {
      ws.toast(`“${basename(path)}” salt okunur öğeler içeriyor; silinemez.`, 'warn');
      return false;
    }
    const inside = isDir ? [...index.entries.keys()].filter((p) => p.startsWith(`${path}/`)).length : 0;
    const linkers = affectedLinkers(path).size;
    const ok = await confirmDialog({
      title: isDir ? 'Klasörü sil' : 'Notu sil',
      message: `“${basename(path)}”${isDir ? ` ve içindeki ${inside} öğe` : ''} sistem çöp kutusuna taşınacak; oradan geri alınabilir.${linkers ? ` ${linkers} notta bu öğeye bağlantı var; bağlantılar çözülemez hâle gelir.` : ''}`,
      okText: 'Çöp kutusuna taşı',
      danger: true,
    });
    if (!ok) return false;
    try {
      unwrap(await bridge.vault.trash(path));
    } catch (err) {
      // Reddedildi: sekmeler açık kalır, dizin diskle eşitlenir.
      await index.refresh('');
      ws.toast(`Silinemedi: ${errorText(err)}`, 'error');
      return false;
    }
    await tabs.closePath(path); // yalnız başarıdan sonra; silinen notun sekmesi kaydedilmeden kapanır
    await index.refresh(path);
    ws.toast(`Çöp kutusuna taşındı: ${basename(path)}`);
    return true;
  };

  // --- Kasa değişiklikleri ----------------------------------------------------
  cleanups.push(index.events.on('change', async ({ removed, events }) => {
    for (const ev of events) {
      if (ev.own) continue;
      if (ev.type === 'rename' && ev.from) {
        tabs.renamePath(ev.from, ev.path);
        renameBookmarks(ev.from, ev.path);
      } else if (ev.type === 'change' || ev.type === 'add') {
        for (const t of tabs.tabsFor(ev.path)) t.view?.externalChange(ev);
      }
    }
    for (const p of removed) {
      for (const t of tabs.tabsFor(p)) {
        if (t.dirty) ws.toast(`“${basename(p)}” diskten silindi; sekmede kaydedilmemiş değişiklik var.`, 'warn');
        else await tabs.close(t, { save: false });
      }
    }
    updateBacklinkCount();
  }));

  // Ayar değişikliği: düşük güç
  cleanups.push(settings.onChange((v) => {
    hooks.onLowPower?.(Boolean(v.lowPower));
    root.style.setProperty('--nw-font-size', `${Number(v.fontSize) || 15}px`);
  }));
  root.style.setProperty('--nw-font-size', `${Number(settings.values.fontSize) || 15}px`);

  // --- Komut kaydı --------------------------------------------------------------
  const noteOps = createNoteOps(ws);
  const activeNote = () => {
    const p = tabs.activePath();
    return p && isMd(p) ? p : null;
  };
  const needNote = (fn) => () => {
    const p = tabs.activePath();
    if (!p) return ws.toast('Önce bir not aç.', 'warn');
    return fn(p);
  };

  ws.quickSwitcher = (query = '') => openPicker({
    host: root,
    label: 'Hızlı geçiş',
    placeholder: 'Not adı yaz… (Enter aç · Ctrl+Enter yeni sekme · Shift+Enter yeni not)',
    query,
    allowCreate: true,
    footer: '↑↓ gez · Enter aç · Ctrl+Enter yeni sekmede · Shift+Enter bu adla yeni not · Esc kapat',
    search: noteSearch(ws),
    onChoose: (path, mods) => {
      if (mods.create) {
        const name = mods.query;
        const existing = index.resolveLink(name, '');
        if (existing && noteName(existing).toLowerCase() === name.toLowerCase()) return ws.openNote(existing, { newTab: mods.newTab });
        return ws.openNote(name, { createIfMissing: true, newTab: mods.newTab });
      }
      return ws.openNote(path, { newTab: mods.newTab });
    },
    onClose: () => {
      if (!root.querySelector('dialog[open]')) tabs.activeView()?.focus();
    },
  });

  ws.commandPalette = () => openPicker({
    host: root,
    label: 'Komut paleti',
    placeholder: 'Komut yaz…',
    search: (q) => {
      const fq = fold(q.trim());
      return commands.list()
        .map((c) => ({ c, s: fq ? fuzzyScore(fq, fold(c.title)) : 0 }))
        .filter((x) => x.s >= 0)
        .sort((a, b) => b.s - a.s || (fq ? 0 : a.c.title.localeCompare(b.c.title, 'tr')))
        .map(({ c }) => ({ title: c.title, hint: c.hint || keyLabel(c.keys), value: c.id }));
    },
    onChoose: (id) => commands.run(id),
  });

  const cycleMode = (dir) => {
    const v = tabs.activeView();
    if (!v) return;
    const i = MODES.indexOf(v.mode || 'source');
    tabs.setMode(MODES[(i + dir + MODES.length) % MODES.length]);
  };

  const builtin = [
    { id: 'notes:quick-switcher', title: 'Hızlı geçiş: notu aç', keys: 'Ctrl+O', global: true, run: () => ws.quickSwitcher() },
    { id: 'notes:command-palette', title: 'Komut paleti', keys: 'Ctrl+P', global: true, run: () => ws.commandPalette() },
    { id: 'notes:new-note', title: 'Yeni not', keys: 'Ctrl+N', global: true, run: () => ws.newNote(tree.selectedDir() || dirname(tabs.activePath() || '')) },
    { id: 'notes:new-folder', title: 'Yeni klasör', run: () => ws.newFolder(tree.selectedDir()) },
    { id: 'notes:global-search', title: 'Kasada ara', keys: 'Ctrl+Shift+F', global: true, run: () => { showPanel('left', 'search', true); search.focus(tabs.activeView()?.getSelection?.() || ''); } },
    { id: 'notes:close-tab', title: 'Sekmeyi kapat', keys: 'Ctrl+W', global: true, run: () => tabs.close() },
    { id: 'notes:toggle-mode', title: 'Kip değiştir: kaynak / okuma', keys: 'Ctrl+E', global: true, run: () => { const v = tabs.activeView(); if (v) tabs.setMode(v.mode === 'source' ? 'reading' : 'source'); } },
    { id: 'notes:cycle-mode', title: 'Kip değiştir: kaynak → okuma → yan yana', run: () => cycleMode(1) },
    { id: 'notes:mode-split', title: 'Yan yana kip', run: () => tabs.setMode('split') },
    { id: 'notes:back', title: 'Geri git', keys: 'Alt+ArrowLeft', global: true, run: () => tabs.back() },
    { id: 'notes:forward', title: 'İleri git', keys: 'Alt+ArrowRight', global: true, run: () => tabs.forward() },
    { id: 'notes:next-tab', title: 'Sonraki sekme', keys: 'Ctrl+Tab', global: true, run: () => tabs.cycle(1) },
    { id: 'notes:prev-tab', title: 'Önceki sekme', keys: 'Ctrl+Shift+Tab', global: true, run: () => tabs.cycle(-1) },
    { id: 'notes:save', title: 'Kaydet', keys: 'Ctrl+S', global: true, run: () => tabs.activeView()?.save() },
    { id: 'notes:daily-note', title: 'Günlük notu aç', run: () => noteOps.dailyNote() },
    { id: 'notes:insert-template', title: 'Şablon ekle', run: () => noteOps.insertTemplate() },
    { id: 'notes:extract-selection', title: 'Seçimi yeni nota çıkar', run: () => noteOps.extractSelection() },
    { id: 'notes:merge-note', title: 'Notu başka nota birleştir', run: () => noteOps.mergeInto() },
    { id: 'notes:toggle-bookmark', title: 'Yer imi ekle/kaldır', run: needNote((p) => ws.toggleBookmark(p)) },
    { id: 'notes:file-recovery', title: 'Dosya kurtarma: sürüm geçmişi', run: needNote((p) => openRecovery(ws, p)) },
    { id: 'notes:settings', title: 'Ayarlar', keys: 'Ctrl+,', global: true, run: () => openSettings(ws) },
    { id: 'notes:rename', title: 'Etkin notu yeniden adlandır', run: needNote((p) => ws.renamePrompt(p)) },
    { id: 'notes:move', title: 'Etkin notu taşı', run: needNote((p) => ws.movePrompt(p)) },
    { id: 'notes:duplicate', title: 'Etkin notu çoğalt', run: needNote((p) => ws.duplicatePath(p)) },
    { id: 'notes:trash', title: 'Etkin notu sil (çöp kutusuna)', run: needNote((p) => ws.trashPath(p)) },
    { id: 'notes:reveal', title: 'Etkin notu dosya ağacında göster', run: needNote((p) => { showPanel('left', 'files', true); tree.reveal(p, { focus: true }); }) },
    { id: 'notes:copy-path', title: 'Etkin notun yolunu kopyala', run: needNote((p) => ws.copyText(p, 'Yol kopyalandı.')) },
    { id: 'notes:show-in-folder', title: 'Dosya yöneticisinde göster', run: needNote((p) => ws.showInFolder(p)) },
    { id: 'notes:show-in-galaxy', title: 'Galakside göster', run: () => { const p = activeNote(); if (!p) return; ws.close().then((ok) => { if (ok !== false) hooks.onShowInGalaxy?.(stripMd(p)); }); } },
    { id: 'notes:close-workspace', title: 'Galaksiye dön', run: () => ws.close() },
    { id: 'notes:toggle-left', title: 'Sol kenar çubuğunu aç/kapat', run: () => toggleSide('left') },
    { id: 'notes:toggle-right', title: 'Sağ kenar çubuğunu aç/kapat', run: () => toggleSide('right') },
    { id: 'notes:show-files', title: 'Dosyaları göster', run: () => { showPanel('left', 'files', true); tree.focus(); } },
    { id: 'notes:show-tags', title: 'Etiketleri göster', run: () => { showPanel('left', 'tags', true); tagsPanel.focus(); } },
    { id: 'notes:show-bookmarks', title: 'Yer imlerini göster', run: () => { showPanel('left', 'bookmarks', true); bookmarksPanel.focus(); } },
    { id: 'notes:show-backlinks', title: 'Geri bağlantıları göster', run: () => showPanel('right', 'backlinks', true) },
    { id: 'notes:show-outgoing', title: 'Giden bağlantıları göster', run: () => showPanel('right', 'outgoing', true) },
    { id: 'notes:show-outline', title: 'Ana hattı göster', run: () => showPanel('right', 'outline', true) },
  ];
  for (const c of builtin) commands.register(c);
  const globalIds = new Set(builtin.filter((c) => c.global).map((c) => c.id));

  // Çalışma alanı kısayolları editörden önce (yakalama evresi); editör komutları kabarcıkta.
  const modalOpen = () => Boolean(root.querySelector('dialog[open]') || root.querySelector('.nw-menu'));
  const onKeyCapture = (event) => {
    if (!ws.isOpen?.() || modalOpen()) return;
    for (const id of globalIds) {
      const c = commands.get(id);
      if (c?.binding && matches(c.binding, event)) {
        event.preventDefault();
        event.stopPropagation();
        commands.run(id);
        return;
      }
    }
  };
  const onKeyBubble = (event) => {
    if (!ws.isOpen?.() || event.defaultPrevented || modalOpen()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      ws.close();
      return;
    }
    // Editörün kaydettiği kısayollar (CodeMirror ele almadıysa)
    for (const c of commands.list()) {
      if (globalIds.has(c.id) || !c.binding) continue;
      if (matches(c.binding, event)) {
        event.preventDefault();
        commands.run(c.id);
        return;
      }
    }
  };
  // Belgeye bağlı: odak gövdeye düşse de (sekme kapanınca) kısayollar çalışır; kapalıyken erken döner.
  document.addEventListener('keydown', onKeyCapture, true);
  document.addEventListener('keydown', onKeyBubble);
  cleanups.push(() => {
    document.removeEventListener('keydown', onKeyCapture, true);
    document.removeEventListener('keydown', onKeyBubble);
  });

  // Pencere kapanmadan / yeniden yüklenmeden önce (KABUK lifecycle): kirli sekmeleri sırayla kaydet;
  // biri kaydedilemezse onu öne getir, bildir ve kapanışı iptal et (false). Ana süreç en çok 4 sn bekler.
  let closeFlow = null;
  async function beforeClose(reason) {
    if (closeFlow) return false; // kullanıcı kararı bekleniyor
    if (await tabs.saveAll()) {
      persistTabs.flush();
      await settings.flush();
      return true;
    }
    // Kaydedilemeyen sekme var: ana süreç en çok 4 sn beklediği için kapanışı hemen iptal et,
    // kararı pencerede sor; kullanıcı seçince kapanışı biz yeniden başlatırız.
    closeFlow = (async () => {
      if (!isOpen) await ws.open();
      const settled = await tabs.settleAll(reason === 'reload' ? 'Yenilemeden' : 'Uygulamayı kapatmadan');
      if (!settled) return;
      persistTabs.flush();
      await settings.flush();
      if (reason === 'reload') location.reload();
      else window.close();
    })().finally(() => {
      closeFlow = null;
    });
    return false;
  }
  ws.beforeClose = beforeClose;
  const lifecycle = window.galaksi?.lifecycle;
  if (lifecycle && typeof lifecycle.onBeforeClose === 'function') {
    const off = lifecycle.onBeforeClose((reason) => beforeClose(reason));
    if (typeof off === 'function') cleanups.push(off);
  }

  // Yedek: lifecycle yoksa en iyi çabayla kaydetmeyi dene
  const onBeforeUnload = () => {
    if (tabs.anyDirty()) tabs.saveAll();
    settings.flush();
  };
  window.addEventListener('beforeunload', onBeforeUnload);
  cleanups.push(() => window.removeEventListener('beforeunload', onBeforeUnload));

  // --- Aç / kapat -------------------------------------------------------------
  let isOpen = false;
  ws.open = async (opts = {}) => {
    if (!isOpen) {
      isOpen = true;
      root.hidden = false;
      hooks.onToggle?.(true);
    }
    if (opts.path) await ws.openNote(opts.path, { newTab: !tabs.list().some((t) => t.path === opts.path) && tabs.list().length > 0 });
    if (opts.switcher) ws.quickSwitcher();
    else if (!opts.path) (tabs.activeView() || null)?.focus?.();
    if (!tabs.active() && !opts.switcher) {
      const first = strip.querySelector('.nw-tab') || galaxyBtn;
      first.focus();
    }
  };
  ws.close = async () => {
    if (!isOpen) return;
    closeMenu();
    if (!(await tabs.settleAll('Galaksiye dönmeden'))) return false;
    settings.flush();
    isOpen = false;
    root.hidden = true;
    hooks.onToggle?.(false);
    return true;
  };
  ws.isOpen = () => isOpen;
  ws.destroy = () => {
    cleanups.forEach((f) => f());
    tabs.destroy();
    [tree, search, tagsPanel, bookmarksPanel, backlinksPanel, outgoingPanel, outlinePanel].forEach((p) => p.destroy());
    index.destroy();
    settings.destroy();
    root.remove();
  };

  // Oturumu geri yükle
  const restorePaths = (session.tabs || []).filter((p) => index.exists(p));
  if (restorePaths.length) await tabs.restore(restorePaths, session.active || 0);
  else ws.onActiveChanged(null);

  return ws;
}

