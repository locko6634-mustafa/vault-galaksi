'use strict';
// IPC kaydı: renderer → ana süreç. Yalnız app://galaksi/ çerçevelerinden gelen çağrılar kabul edilir.

const VAULT_METHODS = ['info', 'tree', 'read', 'write', 'create', 'mkdir', 'rename', 'duplicate', 'trash',
  'search', 'history', 'readVersion'];

function registerIpc({ ipcMain, kasa, settings, shell, isAppUrl, allowedExternal, rebuild, onSettings }) {
  const guard = (fn) => async (event, ...args) => {
    if (!isAppUrl(event.senderFrame?.url || '')) return { ok: false, code: 'forbidden', message: 'İzinsiz çağıran' };
    try {
      return await fn(...args);
    } catch (err) {
      return { ok: false, code: 'io', message: String(err?.message || err) };
    }
  };

  for (const m of VAULT_METHODS) {
    ipcMain.handle(`vault:${m}`, guard((...args) => kasa[m](...args)));
  }
  ipcMain.handle('vault:fileUrl', guard((rel) => kasa.fileUrl(rel)));
  ipcMain.handle('vault:showInFolder', guard(async (rel) => {
    const r = await kasa.absPath(rel);
    if (!r.ok) return r;
    shell.showItemInFolder(r.abs);
    return { ok: true };
  }));

  ipcMain.handle('settings:get', guard(async () => settings.get()));
  ipcMain.handle('settings:set', guard(async (patch) => {
    const r = settings.set(patch);
    if (r.ok) onSettings?.(r);
    return r;
  }));

  ipcMain.handle('galaksi:openExternal', guard(async (url) => {
    if (!allowedExternal(url)) return false;
    await shell.openExternal(String(url));
    return true;
  }));
  ipcMain.handle('galaksi:rebuild', guard(() => rebuild()));
}

module.exports = { registerIpc, VAULT_METHODS };
