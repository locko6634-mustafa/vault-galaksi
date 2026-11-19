'use strict';
// İkinci Beyin - 3B harita: Electron ana süreci.
// Projeyi app:// ile sunar, kasa dosya katmanını (kasa.js) IPC'ye bağlar,
// graph.json'u arka planda build_graph.py ile tazeler.

const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, screen, session, shell } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createKasa } = require('./kasa');
const { createSettings } = require('./ayarlar');
const { registerIpc } = require('./ipc');

const ROOT = path.resolve(__dirname, '..');
const APP_ID = 'ikinci-beyin';                 // WM sınıfı / Wayland app_id
const TITLE = 'İkinci Beyin - 3B harita';
const HOST = 'galaksi';
const START_URL = `app://${HOST}/index.html`;
// Electron'da graf profilin veri klasöründe tutulur (her kasa/profil kendi dosyası);
// renderer yine app://galaksi/data/graph.json ister. Proje içindeki data/graph.json yalnız
// tarayıcı/http.server geliştirme yolu içindir. (userData hazır olunca atanır.)
let GRAPH = null;
const ICON = path.join(ROOT, 'assets', 'icon.png');
const DEFAULT_VAULT = path.join(os.homedir(), 'Masaüstü', 'Vault');
const DEBUG = process.env.GALAKSI_DEBUG === '1';
const GRAPH_QUIET_MS = 2000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.pdf': 'application/pdf',
};

// ---------------------------------------------------------------- başlangıç ayarları
const T0 = Date.now();
app.setName(APP_ID);
// Test/geliştirme: ayrı profil (ayarlar, kurtarma, tek örnek kilidi ayrı olur).
if (process.env.GALAKSI_USERDATA) app.setPath('userData', path.resolve(process.env.GALAKSI_USERDATA));
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('class', APP_ID);
  app.commandLine.appendSwitch('ozone-platform-hint', 'auto');          // Wayland varsa yerel Wayland
  app.commandLine.appendSwitch('enable-wayland-ime');
  app.commandLine.appendSwitch('ignore-gpu-blocklist');                  // WebGL için GPU açık kalsın
  app.commandLine.appendSwitch('enable-gpu-rasterization');
  // ANGLE'ı doğrudan OpenGL arka ucuna sabitle: Wayland'da Vulkan denemesi GPU sürecinin
  // açılışını ~2,5 sn geciktiriyordu (ilk boyama 3,1 sn → 0,6 sn ölçüldü).
  app.commandLine.appendSwitch('use-angle', 'gl');
  if (typeof app.setDesktopName === 'function') app.setDesktopName(`${APP_ID}.desktop`);
}
// Hafiflik: çevrimdışı masaüstü uygulamasında gereksiz Chromium hizmetleri kapalı.
app.commandLine.appendSwitch('enable-features', 'WaylandWindowDecorations');
app.commandLine.appendSwitch('disable-features', [
  'MediaRouter', 'DialMediaRouteProvider', 'GlobalMediaControls', 'HardwareMediaKeyHandling',
  'SpareRendererForSitePerProcess', 'Translate', 'OptimizationHints', 'AutofillServerCommunication',
  'CertificateTransparencyComponentUpdater', 'InterestFeedContentSuggestions', 'BackForwardCache',
].join(','));
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-domain-reliability');
app.commandLine.appendSwitch('no-pings');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let win = null;
let kasa = null;
let settings = null;
let vaultRoot = null;

const log = (...a) => { if (DEBUG) console.log('[galaksi]', ...a); };

// ---------------------------------------------------------------- pencere durumu
const stateFile = () => path.join(app.getPath('userData'), 'pencere.json');

function loadState() {
  const def = { width: 1280, height: 800 };
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    const out = {
      width: Math.max(900, Number(s.width) || def.width),
      height: Math.max(600, Number(s.height) || def.height),
      maximized: !!s.maximized,
    };
    if (Number.isFinite(s.x) && Number.isFinite(s.y)) {
      const visible = screen.getAllDisplays().some(({ workArea: a }) =>
        s.x + 100 > a.x && s.y + 50 > a.y && s.x < a.x + a.width - 100 && s.y < a.y + a.height - 50);
      if (visible) Object.assign(out, { x: s.x, y: s.y });
    }
    return out;
  } catch {
    return def;
  }
}

function saveState() {
  if (!win || win.isDestroyed()) return;
  try {
    const b = win.getNormalBounds();
    fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
    fs.writeFileSync(stateFile(), JSON.stringify({ ...b, maximized: win.isMaximized() }));
  } catch (err) {
    console.warn('[galaksi] pencere durumu kaydedilemedi:', err.message);
  }
}

// ---------------------------------------------------------------- kasa kökü
function resolveVaultRoot() {
  const fromEnv = process.env.GALAKSI_VAULT;
  const fromSettings = settings.get().vaultPath;
  const pick = fromEnv || (typeof fromSettings === 'string' && fromSettings) || DEFAULT_VAULT;
  return path.resolve(pick.replace(/^~(?=$|\/)/, os.homedir()));
}

// ---------------------------------------------------------------- graf üretimi
let buildRunning = null;
let buildAgain = false;
let graphTimer = null;
let graphDeferred = false;

function execBuild() {
  return new Promise((resolve) => {
    const t = Date.now();
    // Windows'ta "python3" yok (ya da Store yönlendiricisi); kurulum betiği gerçek yolu
    // ayarlardaki pythonPath'e yazar. PYTHONUTF8: Türkçe çıktı cp1252 konsolda çökmesin.
    const { pythonPath: py, userName } = settings.get();
    const python = (typeof py === 'string' && py) || (process.platform === 'win32' ? 'python' : 'python3');
    const env = { ...process.env, PYTHONUTF8: '1' };
    if (typeof userName === 'string' && userName.trim()) env.GALAKSI_KULLANICI = userName.trim();
    execFile(python, [path.join(ROOT, 'tools', 'build_graph.py'), vaultRoot, GRAPH],
      { cwd: ROOT, timeout: 120000, maxBuffer: 4 * 1024 * 1024, env },
      (err, stdout, stderr) => {
        if (err) {
          const message = (stderr || err.message || '').trim().split('\n').slice(-3).join(' ');
          console.warn('[galaksi] build_graph başarısız:', message);
          resolve({ ok: false, code: 'io', message });
        } else {
          log(`build_graph ${Date.now() - t} ms: ${stdout.trim()}`);
          resolve({ ok: true, message: stdout.trim() });
        }
      });
  });
}

// Aynı anda tek çalıştırma; çalışırken yeni istek gelirse bitince bir kez daha.
function buildGraph() {
  if (buildRunning) { buildAgain = true; return buildRunning; }
  buildRunning = (async () => {
    let res;
    do {
      buildAgain = false;
      res = await execBuild();
    } while (buildAgain);
    buildRunning = null;
    if (res.ok && win && !win.isDestroyed()) win.webContents.send('graph:updated');
    return res;
  })();
  return buildRunning;
}

const windowActive = () => win && !win.isDestroyed() && win.isVisible() && !win.isMinimized();

// Kasa değişti: 2 sn sessizlik sonrası arka planda graf; pencere gizliyse görünür olunca.
function scheduleGraph() {
  if (graphTimer) clearTimeout(graphTimer);
  graphTimer = null;
  if (!windowActive()) { graphDeferred = true; return; }
  graphTimer = setTimeout(() => { graphTimer = null; buildGraph(); }, GRAPH_QUIET_MS);
}

function resumeDeferred() {
  if (graphDeferred && windowActive()) { graphDeferred = false; scheduleGraph(); }
}

// ---------------------------------------------------------------- app:// protokolü
function registerProtocol() {
  const realRoot = fs.realpathSync(ROOT);
  protocol.handle('app', async (request) => {
    try {
      const url = new URL(request.url);
      if (url.host !== HOST) return respond(403);
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/data/graph.json') {                     // profile özgü graf
        const body = await fs.promises.readFile(GRAPH).catch(() => null);
        return body ? respond(200, body, MIME['.json']) : respond(404);
      }
      if (rel.startsWith('/kasa/')) {                      // kasa medyası (salt okunur)
        const r = await kasa.mediaPath(rel.slice('/kasa/'.length));
        if (!r.ok) return respond(r.code === 'not-found' ? 404 : 403);
        return respond(200, await fs.promises.readFile(r.abs), MIME['.' + r.ext] || 'application/octet-stream');
      }
      if (rel === '/' || rel === '') rel = '/index.html';
      const file = path.resolve(ROOT, '.' + rel);
      if (!file.startsWith(ROOT + path.sep)) return respond(403);
      const real = await fs.promises.realpath(file).catch(() => null);
      if (!real) return respond(404);
      if (!real.startsWith(realRoot + path.sep)) return respond(403);
      const st = await fs.promises.stat(real);
      if (!st.isFile()) return respond(404);
      const body = await fs.promises.readFile(real);
      return respond(200, body, MIME[path.extname(real).toLowerCase()] || 'application/octet-stream');
    } catch (err) {
      console.warn('[galaksi] protokol hatası:', err.message);
      return respond(500);
    }

    function respond(code, body = null, type = 'text/plain; charset=utf-8') {
      if (DEBUG && code !== 200) log(`${code} ${request.url}`);
      return new Response(body ?? String(code), {
        status: code,
        headers: { 'Content-Type': type, 'Cache-Control': 'no-cache' },
      });
    }
  });
}

// ---------------------------------------------------------------- güvenlik
function allowedExternal(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'obsidian:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function isAppUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'app:' && u.host === HOST;
  } catch {
    return false;
  }
}

function hardenContents(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (allowedExternal(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      if (allowedExternal(url)) shell.openExternal(url);
    }
  });
  contents.on('will-redirect', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
}

function applySpellcheck(s) {
  const on = s && s.spellcheck === true;
  session.defaultSession.setSpellCheckerEnabled(on);
  if (on) {
    try { session.defaultSession.setSpellCheckerLanguages(['tr']); } catch (err) { console.warn('[galaksi] yazım denetimi:', err.message); }
  }
}

// ---------------------------------------------------------------- menü
// ---------------------------------------------------------------- kapanış el sıkışması
// Renderer window.galaksi.lifecycle.onBeforeClose(cb) ile kaydolur. Kapatma, çıkış ve
// arayüz yenilemeden önce sorulur: true → devam, false → iptal; 4 sn yanıt yoksa devam.
const ASK_TIMEOUT_MS = 10000;
let nonInteractive = false;
let activeDialogAbort = null; // açık zaman aşımı kutusu (sinyalde kapatılır)   // SIGTERM/SIGINT/SIGHUP (oturum kapanışı): iletişim kutusu yok, en çok 10 sn bekle
const testHooks = {};         // yalnız GALAKSI_DEBUG öz-testi: { dialog(win) → Promise<0|1> }

// Zaman aşımı sorusu: 0 = Bekle (varsayılan), 1 = Yine de kapat
async function timeoutDialog(reason, signal) {
  if (testHooks.dialog) return testHooks.dialog(reason);
  const r = await dialog.showMessageBox(win, {
    type: 'warning',
    title: 'İkinci Beyin',
    message: 'Notlar hâlâ kaydediliyor olabilir.',
    detail: reason === 'reload' ? 'Arayüz yine de yeniden yüklensin mi?' : 'Uygulama yine de kapatılsın mı?',
    buttons: ['Bekle', 'Yine de kapat'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    signal,
  });
  return r.response;
}
const FORCE_WINDOW_MS = 2000;
let lcListeners = 0;          // renderer'daki kayıtlı dinleyici sayısı (sayfa yüklemede sıfırlanır)
let lcSeq = 0;
const lcPending = new Map();  // id -> resolve
let allowClose = false;
let quitting = false;
let asking = null;            // sürmekte olan sorgu (Promise)
let lastCloseAttempt = 0;

ipcMain.on('lifecycle:count', (event, n) => {
  if (!win || event.sender !== win.webContents) return;
  lcListeners = Math.max(0, Number(n) || 0);
});
ipcMain.on('lifecycle:reply', (event, msg) => {
  if (!win || event.sender !== win.webContents || !msg) return;
  const done = lcPending.get(msg.id);
  if (done) { lcPending.delete(msg.id); done(msg.result !== false); }
});

function askRenderer(reason) {
  if (!win || win.isDestroyed() || lcListeners === 0 || win.webContents.isCrashed()) return Promise.resolve(true);
  if (asking) return asking;
  const id = ++lcSeq;
  const t = Date.now();
  asking = new Promise((resolve) => {
    let settled = false;
    let dialogAbort = null;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      lcPending.delete(id);
      clearTimeout(timer);
      if (dialogAbort) dialogAbort.abort();             // yanıt gelince açık kutuyu kapat
      resolve(r);
    };
    const onTimeout = async () => {
      if (settled) return;
      if (nonInteractive || !win || win.isDestroyed()) { finish('timeout'); return; }
      dialogAbort = new AbortController();
      activeDialogAbort = dialogAbort;
      log(`kapanış el sıkışması: ${ASK_TIMEOUT_MS} ms yanıt yok, iletişim kutusu`);
      const choice = await timeoutDialog(reason, dialogAbort.signal).catch(() => 0);
      dialogAbort = null;
      activeDialogAbort = null;
      if (settled) return;
      if (choice === 1) finish('zorla');
      else timer = setTimeout(onTimeout, ASK_TIMEOUT_MS);      // Bekle: bir 10 sn daha
    };
    let timer = setTimeout(onTimeout, ASK_TIMEOUT_MS);
    lcPending.set(id, (ok) => finish(ok));
    win.webContents.send('lifecycle:beforeClose', { id, reason });
  }).then((r) => {
    asking = null;
    log(`kapanış el sıkışması: neden=${reason} sonuç=${r} süre=${Date.now() - t} ms`);
    return r !== false;
  });
  return asking;
}

// Oturum kapanışı / SIGTERM: Electron sinyali yerel olarak işleyip doğrudan 'before-quit'
// yayar (Node'un process.on('SIGTERM') dinleyicisi çağrılmadı; ölçüldü). Kullanıcı Çıkış'ı
// seçmeden gelen çıkış bu yoldur: iletişim kutusu açmadan en çok 10 sn bekle.
let userQuit = false;
function quitByUser() { userQuit = true; app.quit(); }

function onWindowClose(event) {
  if (allowClose) { saveState(); return; }
  event.preventDefault();
  const now = Date.now();
  if (now - lastCloseAttempt < FORCE_WINDOW_MS && asking) {        // ikinci deneme: zorla kapat
    log('kapanış: ikinci deneme, zorla kapatılıyor');
    allowClose = true;
    saveState();
    win.destroy();
    return;
  }
  lastCloseAttempt = now;
  if (asking) return;
  const reason = quitting ? 'quit' : 'close';
  askRenderer(reason).then((ok) => {
    if (!win || win.isDestroyed()) return;
    if (ok) {
      // destroy: önlenmiş bir kapanıştan sonra app.quit()/close() yeniden tetiklenmeyebiliyor
      // (SIGTERM ile çıkışta görüldü); pencere 'closed' → window-all-closed → çıkış.
      allowClose = true;
      saveState();
      win.destroy();
      if (reason === 'quit') app.quit();
    } else {
      quitting = false;
      userQuit = false;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });
}

async function reloadUi() {
  if (!win || win.isDestroyed()) return false;
  const ok = await askRenderer('reload');
  if (ok && win && !win.isDestroyed()) win.webContents.reloadIgnoringCache();
  return ok;
}

function buildMenu() {
  const template = [
    {
      label: 'Düzenle',
      submenu: [
        { role: 'cut', label: 'Kes' },
        { role: 'copy', label: 'Kopyala' },
        { role: 'paste', label: 'Yapıştır' },
        { role: 'selectAll', label: 'Tümünü Seç' },
      ],
    },
    {
      label: 'Görünüm',
      submenu: [
        // Yalnız kasayı tarar → graph:updated; sayfa yeniden yüklenmez.
        { label: 'Yeniden Tara', accelerator: 'CmdOrCtrl+R', click: () => buildGraph() },
        { label: 'Arayüzü Yeniden Yükle', accelerator: 'CmdOrCtrl+Shift+R', click: () => reloadUi() },
        { type: 'separator' },
        { label: 'Tam Ekran', accelerator: 'F11', click: () => win && win.setFullScreen(!win.isFullScreen()) },
        { role: 'toggleDevTools', label: 'Geliştirici Araçları', accelerator: 'CmdOrCtrl+Shift+I' },
      ],
    },
    {
      label: 'Pencere',
      submenu: [
        { role: 'minimize', label: 'Küçült' },
        // Ctrl+W bilerek yok: çalışma alanında "sekmeyi kapat" olarak renderer'a ulaşmalı.
        { label: 'Çıkış', accelerator: 'CmdOrCtrl+Q', click: () => quitByUser() },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------- pencere
function createWindow() {
  const st = loadState();
  win = new BrowserWindow({
    title: TITLE,
    width: st.width,
    height: st.height,
    x: st.x,
    y: st.y,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#000000',
    icon: ICON,
    show: false,
    autoHideMenuBar: process.platform === 'linux',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      spellcheck: true,                 // ayardan açılıp kapanır (applySpellcheck)
      backgroundThrottling: true,
    },
  });
  if (st.maximized) win.maximize();
  win.on('page-title-updated', (e) => e.preventDefault());   // başlık sabit kalsın
  if (DEBUG) {
    win.webContents.once('dom-ready', () => log(`dom-ready: ${Date.now() - T0} ms`));
    win.webContents.once('did-finish-load', () => log(`did-finish-load: ${Date.now() - T0} ms`));
  }
  win.once('ready-to-show', () => {
    log(`ilk boyama (ready-to-show): ${Date.now() - T0} ms (ana süreç başlangıcından)`);
    win.show();
  });
  setTimeout(() => win && !win.isDestroyed() && !win.isVisible() && win.show(), 3000);
  win.on('show', resumeDeferred);
  win.on('restore', resumeDeferred);
  win.on('focus', resumeDeferred);
  win.on('close', onWindowClose);
  win.webContents.on('did-start-navigation', (d) => {
    if (d.isMainFrame && !d.isSameDocument) lcListeners = 0;          // yeni sayfa: preload yeniden kaydeder
  });
  win.webContents.on('render-process-gone', () => { lcListeners = 0; });
  win.on('closed', () => { win = null; });
  return win;
}

app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

app.on('web-contents-created', (_e, contents) => hardenContents(contents));

app.whenReady().then(async () => {
  settings = createSettings(path.join(app.getPath('userData'), 'ayarlar.json'));
  GRAPH = path.join(app.getPath('userData'), 'graph.json');
  vaultRoot = resolveVaultRoot();
  if (!fs.existsSync(vaultRoot) || !fs.statSync(vaultRoot).isDirectory()) {
    dialog.showErrorBox('İkinci Beyin açılamadı',
      `Kasa klasörü bulunamadı:\n${vaultRoot}\n\nGALAKSI_VAULT ya da ayarlardaki vaultPath değerini kontrol edin.`);
    app.quit();
    return;
  }
  log(`kasa: ${vaultRoot}`);
  kasa = createKasa({
    root: vaultRoot,
    recoveryDir: path.join(app.getPath('userData'), 'kurtarma'),
    trash: (abs) => shell.trashItem(abs),
  });
  kasa.onChange((ev) => {
    if (win && !win.isDestroyed()) win.webContents.send('vault:change', ev);
    scheduleGraph();
  });

  registerProtocol();
  registerIpc({
    ipcMain, kasa, settings, shell, isAppUrl, allowedExternal,
    rebuild: () => buildGraph(),
    onSettings: applySpellcheck,
  });
  buildMenu();
  // Çevrimdışı garantisi: renderer'dan hiçbir ağ isteği çıkmaz (app:// ve devtools:// serbest).
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (details, cb) => {
      log(`ağ isteği engellendi: ${details.url}`);
      cb({ cancel: true });
    });
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) =>
    cb(['fullscreen', 'clipboard-sanitized-write'].includes(permission)));
  applySpellcheck(settings.get());

  log(`whenReady→pencere: ${Date.now() - T0} ms`);
  createWindow();
  if (fs.existsSync(GRAPH)) {
    // Mevcut veriyle hemen aç; tarama arka planda, bitince graph:updated.
    win.webContents.once('did-finish-load', () => buildGraph());
    await win.loadURL(START_URL);
  } else {
    const result = await buildGraph();
    if (!result.ok && !fs.existsSync(GRAPH)) {
      dialog.showErrorBox('İkinci Beyin açılamadı',
        'Kasa taranamadı ve kayıtlı veri (data/graph.json) bulunamadı.\n\n' +
        `Ayrıntı: ${result.message || 'bilinmeyen hata'}\n\npython3 kurulu mu kontrol edin.`);
      app.quit();
      return;
    }
    if (win) await win.loadURL(START_URL);
  }
  kasa.watch().catch((err) => console.warn('[galaksi] izleme başlatılamadı:', err.message));
  if (DEBUG) {
    // Ölçüm için: SIGUSR2 pencereyi gizler/gösterir.
    process.on('SIGUSR2', () => { if (win) { if (win.isVisible()) win.hide(); else win.show(); log('pencere görünür:', win.isVisible()); } });
  }
  if (DEBUG) {
    const oz = require('./ozTest');
    oz.run({ win, vaultRoot, defaultVault: DEFAULT_VAULT, log })
      .then(() => ['1', '2', '3'].includes(process.env.GALAKSI_OZTEST_KAPANIS) &&
        oz.runLifecycle({ win, log, reloadUi, getListeners: () => lcListeners, testHooks, timeoutDialog }))
      .catch((e) => log('öz-test hatası', e));
  }
});

app.on('before-quit', () => {
  quitting = true;
  if (!userQuit && !allowClose && !nonInteractive) {
    nonInteractive = true;
    log('etkileşimsiz çıkış (sinyal/oturum kapanışı)');
    if (activeDialogAbort) activeDialogAbort.abort();
  }
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => kasa?.close());
