// Kasa köprüsü: Electron'da `window.galaksi` (preload), tarayıcıda bellek içi sahte kasa.

let pending = null;

/** @returns {Promise<{ vault: object, settings: object, graph: object, mock: boolean }>} */
export function getBridge() {
  if (pending) return pending;
  const g = window.galaksi;
  if (g && g.vault && typeof g.vault.read === 'function') {
    pending = Promise.resolve({
      mock: false,
      vault: g.vault,
      settings: g.settings || { get: async () => ({}), set: async (p) => p },
      graph: g.graph || { onUpdated: () => () => {} },
    });
  } else {
    pending = import('./mock-vault.js').then((m) => m.getMockBridge());
  }
  return pending;
}
