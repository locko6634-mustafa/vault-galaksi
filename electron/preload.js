'use strict';
// Sandbox'lı preload: sayfaya yalnız window.galaksi köprüsünü açar.
const { contextBridge, ipcRenderer } = require('electron');

// Kapanış el sıkışması: tüm dinleyiciler true derse devam; biri false derse (ya da hata
// fırlatırsa) iptal.
const closeCbs = new Set();
ipcRenderer.on('lifecycle:beforeClose', async (_e, msg) => {
  const results = await Promise.all([...closeCbs].map(async (cb) => {
    try { return (await cb(msg.reason)) !== false; } catch { return false; }
  }));
  ipcRenderer.send('lifecycle:reply', { id: msg.id, result: results.every(Boolean) });
});

const call = (ch) => (...args) => ipcRenderer.invoke(ch, ...args);

function subscribe(channel, cb) {
  if (typeof cb !== 'function') return () => {};
  const handler = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('galaksi', {
  openExternal: (url) => ipcRenderer.invoke('galaksi:openExternal', String(url)),
  rebuild: call('galaksi:rebuild'),
  vault: {
    info: call('vault:info'),
    tree: call('vault:tree'),
    read: call('vault:read'),
    write: call('vault:write'),
    create: call('vault:create'),
    mkdir: call('vault:mkdir'),
    rename: call('vault:rename'),
    duplicate: call('vault:duplicate'),
    trash: call('vault:trash'),
    search: call('vault:search'),
    history: call('vault:history'),
    readVersion: call('vault:readVersion'),
    showInFolder: call('vault:showInFolder'),
    // Başarıda doğrudan 'app://galaksi/kasa/…' dizgesi, hatada { ok:false, code, message }.
    fileUrl: (p) => ipcRenderer.invoke('vault:fileUrl', p).then((r) => (r && r.ok ? r.url : r)),
    onChange: (cb) => subscribe('vault:change', cb),
  },
  graph: {
    onUpdated: (cb) => subscribe('graph:updated', () => cb()),
  },
  lifecycle: {
    // cb(neden: 'close'|'quit'|'reload') → boolean | Promise<boolean>; false kapatmayı iptal eder.
    // Dönen işlev aboneliği kaldırır.
    onBeforeClose: (cb) => {
      if (typeof cb !== 'function') return () => {};
      closeCbs.add(cb);
      ipcRenderer.send('lifecycle:count', closeCbs.size);
      return () => {
        if (closeCbs.delete(cb)) ipcRenderer.send('lifecycle:count', closeCbs.size);
      };
    },
  },
  settings: {
    get: call('settings:get'),
    set: call('settings:set'),
  },
});
