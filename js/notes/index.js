// Not çalışma alanının girişi (tembel yüklenir). Galaksinin üstüne tam pencere açılır.
//   openWorkspace({ path?, switcher?, onToggle, onShowInGalaxy, onLowPower, refreshGraph })
//   closeWorkspace()
import { getBridge } from './core/bridge.js';

// editor.css / reading.css'yi EDİTÖR modülleri kendileri yükler.
const STYLES = ['css/notes/workspace.css'];

let ws = null;
let creating = null;
let hooks = {};
let graphUnsub = null;

function loadStyles() {
  return Promise.all(STYLES.map((href) => {
    if (document.querySelector(`link[data-notes-css="${href}"]`)) return Promise.resolve();
    return new Promise((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.dataset.notesCss = href;
      link.addEventListener('load', resolve, { once: true });
      link.addEventListener('error', () => {
        console.warn('Stil yüklenemedi:', href);
        resolve();
      }, { once: true });
      document.head.append(link);
    });
  }));
}

/** Kancalar her açılışta güncellenir; çalışma alanı aynı nesne üzerinden çağırır. */
const proxyHooks = {
  onToggle: (open) => hooks.onToggle?.(open),
  onShowInGalaxy: (id) => hooks.onShowInGalaxy?.(id),
  onLowPower: (on) => hooks.onLowPower?.(on),
};

export async function openWorkspace(opts = {}) {
  const { path, switcher, ...rest } = opts;
  hooks = { ...hooks, ...rest };
  if (!ws) {
    if (!creating) {
      creating = (async () => {
        await loadStyles();
        const { createWorkspace } = await import('./workspace.js');
        const created = await createWorkspace(document.body, proxyHooks);
        // Tarayıcı kipinde sahte kasanın graph.onUpdated'i de galaksiyi yeniler (Electron'da app.js bağlar).
        const bridge = await getBridge();
        if (bridge.mock && !graphUnsub) graphUnsub = bridge.graph.onUpdated(() => hooks.refreshGraph?.());
        return created;
      })();
    }
    try {
      ws = await creating;
    } finally {
      creating = null;
    }
  }
  await ws.open({ path, switcher });
  return ws;
}

export async function closeWorkspace() {
  if (ws) await ws.close();
}

export function isWorkspaceOpen() {
  return Boolean(ws && ws.isOpen());
}

export function destroyWorkspace() {
  if (graphUnsub) graphUnsub();
  graphUnsub = null;
  ws?.destroy();
  ws = null;
}
