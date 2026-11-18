// Uygulama girişi: veriyi yükler, sahneyi kurar, arayüzü sahneye bağlar.
// Not çalışma alanı (js/notes/**) tembel yüklenir: yalnız "Notlar" / Ctrl+O / "Notu aç" ile.
import { h } from './ui/dom.js';
import { createModel, isValidGraph } from './ui/model.js';
import { createHud } from './ui/hud.js';
import { createWelcome } from './ui/welcome.js';
import { createDashboard } from './ui/dashboard.js';
import { createDrawer } from './ui/drawer.js';
import { createDetail } from './ui/detail.js';

const DATA_URL = 'data/graph.json';
const SCENE_URL = './scene/index.js';
const NOTES_URL = './notes/index.js';
const ZOOM_STEP = 1.35;
const DETAIL_OVERLAP_PX = 900; // bu genişliğin altında ayrıntı paneli karşılamayla çakışır

async function loadGraph() {
  const res = await fetch(DATA_URL, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!isValidGraph(data)) throw new Error('Geçersiz veri şeması');
  return data;
}

function showError() {
  const msg = h('div', { class: 'state-msg', attrs: { role: 'alert' } }, [
    h('p', {}, [
      document.createTextNode('Veri bulunamadı. Uygulamayı yeniden başlat ya da '),
      h('code', { text: 'python3 tools/build_graph.py' }),
      document.createTextNode(' çalıştır.'),
    ]),
  ]);
  document.body.append(msg);
}

/** Sahne yüklenemezse arayüz yine çalışsın diye boş API */
const NOOP_SCENE = {
  focusGroup() {},
  focusPage() {},
  reset() {},
  zoom() {},
  setPaused() {},
  isPaused: () => false,
  resize() {},
  dispose() {},
};

async function main() {
  const sceneEl = document.getElementById('scene');
  const uiEl = document.getElementById('ui');

  let data;
  try {
    data = await loadGraph();
  } catch (err) {
    console.warn('graph.json yüklenemedi:', err);
    showError();
    return;
  }

  let model = createModel(data);
  let scene = NOOP_SCENE;
  let paused = false;

  const panels = { dashboard: null, drawer: null, detail: null };
  const notes = { mod: null, open: false, loading: null };

  const hud = createHud(uiEl, {
    user: model.user,
    onHome: () => panels.dashboard.open(),
    onPages: () => (panels.drawer.isOpen() ? panels.drawer.close() : openDrawer()),
    onNotes: () => openNotes(),
    onBack: () => resetView(),
    onZoomOut: () => scene.zoom(1 / ZOOM_STEP),
    onZoomIn: () => scene.zoom(ZOOM_STEP),
    onReset: () => resetView(),
    onTogglePause: () => {
      paused = !(typeof scene.isPaused === 'function' ? scene.isPaused() : paused);
      scene.setPaused(paused);
      hud.setPaused(paused);
    },
    onToggleBackground: () => {
      const on = !(scene.isBackground?.() ?? false);
      scene.setBackground?.(on);
      hud.setBackground(on);
      window.galaksi?.settings?.set?.({ arkaPlanda: on })?.catch?.(() => {});
    },
    onFullscreen: () => {
      if (document.fullscreenElement) document.exitFullscreen?.();
      else document.documentElement.requestFullscreen?.().catch(() => {});
    },
  });

  // Sayfa açılınca sahne o sayfanın grubuna odaklanır; bu "sayfa odağı" karşılamayı gizlemez
  // (yalnız açıkça seçilen grup odağı gizler).
  let pageGroup = null;
  const openPage = (id, ideaIndex = null) => {
    if (!model.pageById.has(id)) return;
    pageGroup = model.pageById.get(id).group || null;
    panels.drawer.close();
    panels.detail.open(id, ideaIndex);
    scene.focusPage(id);
  };

  const openDrawer = (opts) => {
    panels.detail.close();
    panels.drawer.open(opts);
  };

  // Karşılama paneli kalıcıdır; yalnız üstünü örten şeyler açıkken geçici gizlenir.
  const welcome = createWelcome(uiEl, model, { openPage, openDrawer });
  const hideWelcome = (reason, on) => welcome.setHidden(reason, Boolean(on));
  const detailCovers = () => Boolean(panels.detail?.isOpen()) && window.innerWidth < DETAIL_OVERLAP_PX;

  function buildPanels() {
    panels.dashboard = createDashboard(document.body, model, {
      openPage,
      focusGroup: (key) => {
        panels.detail.close();
        panels.drawer.close();
        pageGroup = null;
        scene.focusGroup(key);
      },
      onToggle: (open) => {
        hud.setExpanded('home', open);
        hideWelcome('dashboard', open);
      },
    });
    panels.drawer = createDrawer(uiEl, model, {
      openPage,
      onToggle: (open) => {
        hud.setExpanded('pages', open);
        hideWelcome('drawer', open);
      },
    });
    panels.detail = createDetail(uiEl, model, {
      openPage,
      openNote: (path) => openNotes({ path }),
      onToggle: () => hideWelcome('detail', detailCovers()),
    });
  }
  buildPanels();

  let groupKey = null;
  function setGroup(key) {
    groupKey = key || null;
    hud.setGroup(key ? model.groupLabel(key) : null);
    if (!key) pageGroup = null;
    hideWelcome('group', Boolean(key) && key !== pageGroup);
  }

  function resetView() {
    panels.detail.close();
    panels.drawer.close();
    scene.reset();
    setGroup(null);
  }

  // --- Not çalışma alanı (tembel) -------------------------------------------
  async function loadNotes() {
    if (notes.mod) return notes.mod;
    if (!notes.loading) {
      notes.loading = import(NOTES_URL).then((m) => {
        notes.mod = m;
        return m;
      }).finally(() => {
        notes.loading = null;
      });
    }
    return notes.loading;
  }

  async function openNotes(opts = {}) {
    let mod;
    try {
      mod = await loadNotes();
    } catch (err) {
      console.error('Not çalışma alanı yüklenemedi:', err);
      return;
    }
    await mod.openWorkspace({
      ...opts,
      onToggle: (open) => {
        notes.open = open;
        scene.setActive?.(!open);
        uiEl.toggleAttribute('inert', open);
        hideWelcome('notes', open);
        if (!open) scene.resize();
      },
      onShowInGalaxy: (pageId) => {
        if (model.pageById.has(pageId)) openPage(pageId);
      },
      onLowPower: (on) => scene.setLowPower?.(Boolean(on)),
      refreshGraph,
    });
  }

  // --- graph.onUpdated: veri yerinde yenilenir -------------------------------
  let refreshing = null;
  async function refreshGraph() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      let next;
      try {
        next = await loadGraph();
      } catch (err) {
        console.warn('graph.json yenilenemedi:', err);
        return;
      }
      data = next;
      model = createModel(next);
      scene.setData?.(next);
      welcome.update(model);
      const detailId = panels.detail.isOpen() ? panels.detail.current() : null;
      const dashOpen = panels.dashboard.isOpen();
      const drawerOpen = panels.drawer.isOpen();
      panels.dashboard.destroy();
      panels.drawer.destroy();
      panels.detail.destroy();
      buildPanels();
      if (dashOpen) panels.dashboard.open();
      if (drawerOpen) panels.drawer.open();
      if (detailId && model.pageById.has(detailId)) panels.detail.open(detailId);
    })().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }
  try {
    window.galaksi?.graph?.onUpdated?.(() => refreshGraph());
  } catch (err) {
    console.warn('graph.onUpdated bağlanamadı:', err);
  }

  document.addEventListener('keydown', (event) => {
    if (notes.open) return; // çalışma alanı kendi kısayollarını yönetir
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'o') {
      event.preventDefault();
      if (panels.dashboard.isOpen()) panels.dashboard.close();
      openNotes({ switcher: true });
      return;
    }
    if (event.key !== 'Escape' || panels.dashboard.isOpen()) return;
    if (panels.detail.isOpen()) panels.detail.close();
    else if (panels.drawer.isOpen()) panels.drawer.close();
    else if (groupKey) resetView(); // açık panel yokken grup odağından çık
  });

  document.addEventListener('fullscreenchange', () => {
    hud.setFullscreen(Boolean(document.fullscreenElement));
    scene.resize();
  });
  window.addEventListener('resize', () => {
    scene.resize();
    hideWelcome('detail', detailCovers());
  });

  // Sahne
  try {
    const { createGalaxy } = await import(SCENE_URL);
    scene = createGalaxy(sceneEl, data, {
      onPageClick: (pageId, ideaIndex) => {
        panels.drawer.close();
        panels.detail.open(pageId, Number.isInteger(ideaIndex) ? ideaIndex : null);
      },
      onGroupFocus: (key) => setGroup(key),
      onHome: () => panels.dashboard.open(),
      onFps: (fps) => hud.setFps(fps),
    }) || NOOP_SCENE;
    paused = typeof scene.isPaused === 'function' ? Boolean(scene.isPaused()) : false;
    hud.setPaused(paused);
  } catch (err) {
    console.warn('Sahne kurulamadı:', err);
  }

  // Düşük güç ayarı (varsa) açılışta uygulanır; tarayıcıda ayar yoksa atlanır.
  try {
    const s = await window.galaksi?.settings?.get?.();
    if (s && s.lowPower) scene.setLowPower?.(true);
    if (s && s.arkaPlanda === true) { scene.setBackground?.(true); hud.setBackground(true); }
  } catch {
    /* ayar okunamadı */
  }
}

main();
