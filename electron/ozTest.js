'use strict';
// GALAKSI_DEBUG=1 iken uçtan uca öz-test: window.galaksi API'sini renderer içinden
// bir kez çalıştırır ve sonuçları loglar. Gerçek kasada ASLA çalışmaz.
const fs = require('node:fs');
const { app } = require('electron');

async function run({ win, vaultRoot, defaultVault, log }) {
  const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
  const gpu = () => { const g = app.getGPUFeatureStatus(); return `gpu_compositing=${g.gpu_compositing} webgl=${g.webgl} rasterization=${g.rasterization} opengl=${g.opengl}`; };
  log('gpu (yüklemede):', gpu());
  await new Promise((r) => setTimeout(r, 5000));
  log('gpu (5 sn sonra):', gpu());
  if (real(vaultRoot) === real(defaultVault)) {
    log('öz-test atlandı: gerçek kasa açık (yalnız GALAKSI_VAULT test kasasıyla çalışır)');
    return;
  }
  // QA öz-testi için ön hazırlık (yalnız test kasasında): izinle kilitli dosyalar
  const path = require('node:path');
  const qa = path.join(vaultRoot, 'e2e-qa');
  fs.mkdirSync(qa, { recursive: true });
  fs.writeFileSync(path.join(qa, 'hedef.md'), '# Hedef\n');
  fs.writeFileSync(path.join(qa, 'kilitli-baglanti.md'), 'bak [[hedef]]\n');
  fs.writeFileSync(path.join(qa, 'izinsiz.md'), 'dokunma\n');
  fs.chmodSync(path.join(qa, 'kilitli-baglanti.md'), 0o444);
  fs.chmodSync(path.join(qa, 'izinsiz.md'), 0o444);
  const script = `(async () => {
    const out = [];
    const rec = (name, r) => out.push(name + ' -> ' + JSON.stringify(r).slice(0, 260));
    const g = window.galaksi, v = g.vault;
    const events = [];
    const graphTimes = [];
    const off1 = v.onChange((e) => events.push(e));
    const off2 = g.graph.onUpdated(() => { graphTimes.push(Date.now()); });
    rec('data/graph.json (renderer)', await fetch('data/graph.json').then((r) => r.json()).then((d) => ({ sayfa: d.pages.length, uretim: d.generated })));
    const cm = await import('./vendor/cm.js');
    rec('vendor/cm.js', Object.keys(cm).sort());
    const md = await import('./vendor/md.js');
    rec('vendor/md.js', Object.keys(md).sort().concat(new md.MarkdownIt().render('**a**').trim()));
    rec('info', await v.info());
    const t = await v.tree();
    rec('tree', { ok: t.ok, entries: t.entries.length, ilk: t.entries[0] });
    const rcp = t.entries.find((e) => e.path.startsWith('receipts/') && e.type === 'file');
    rec('read(receipts…)', rcp ? await v.read(rcp.path).then((r) => ({ ok: r.ok, readOnly: r.readOnly, len: r.content.length })) : 'kasada receipt yok');
    rec('read(../SOZLESME.md)', await v.read('../SOZLESME.md'));
    rec('create', await v.create('e2e-test/deneme.md', '# Deneme\\n'));
    rec('create(again)', await v.create('e2e-test/deneme.md', 'x'));
    rec('create(baglanan)', await v.create('e2e-test/baglanan.md', 'bak: [[deneme]] ve [[deneme|takma]]\\n'));
    const r1 = await v.read('e2e-test/deneme.md');
    rec('read', { ok: r1.ok, sha: r1.sha256.slice(0, 12), content: r1.content });
    rec('write(doğru sha)', await v.write('e2e-test/deneme.md', '# Deneme 2\\r\\n', r1.sha256));
    rec('write(eski sha)', await v.write('e2e-test/deneme.md', 'ezme', r1.sha256).then((r) => ({ ok: r.ok, code: r.code, current: r.current && r.current.content })));
    rec('write(salt okunur)', await v.write('AGENTS.md', 'x', null));
    const h = await v.history('e2e-test/deneme.md');
    rec('history', h);
    rec('readVersion', h.versions.length ? await v.readVersion('e2e-test/deneme.md', h.versions[0].id) : 'sürüm yok');
    rec('mkdir', await v.mkdir('e2e-test/alt'));
    rec('rename(updateLinks)', await v.rename('e2e-test/deneme.md', 'e2e-test/alt/deneme-yeni.md', { updateLinks: true }));
    rec('read(baglanan)', (await v.read('e2e-test/baglanan.md')).content);
    rec('duplicate', await v.duplicate('e2e-test/alt/deneme-yeni.md'));
    rec('trash(gerçek çöp)', await v.trash('e2e-test/alt/deneme-yeni 1.md'));
    rec('search', await v.search('deneme', { limit: 5 }).then((r) => ({ ok: r.ok, n: r.results.length, ilk: r.results[0] && r.results[0].path })));
    rec('fileUrl', await v.fileUrl('🔮 850-Companion/a b.png'));
    rec('showInFolder(../x)', await v.showInFolder('../x'));
    rec('settings.set', await g.settings.set({ e2eTest: 1 }).then((r) => ({ ok: r.ok, e2eTest: r.e2eTest })));
    rec('settings.get', await g.settings.get().then((r) => ({ ok: r.ok, e2eTest: r.e2eTest })));
    rec('settings.set(null)', await g.settings.set({ e2eTest: null }).then((r) => ({ ok: r.ok, e2eTest: r.e2eTest })));
    rec('openExternal(file:)', await g.openExternal('file:///etc/passwd'));
    rec('çevrimdışı: uzak görsel', await new Promise((res) => { const im = new Image(); im.onload = () => res('YÜKLENDİ (olmamalı)'); im.onerror = () => res('yüklenmedi (engellendi)'); im.src = 'https://example.com/uzak-gorsel.png?t=' + Date.now(); }));
    rec('çevrimdışı: fetch', await fetch('https://example.com/').then((r) => 'YANIT ' + r.status + ' (olmamalı)', (e) => 'reddedildi: ' + e.message));
    rec('çevrimdışı: websocket', await new Promise((res) => { const ws = new WebSocket('wss://example.com/'); ws.onopen = () => res('AÇILDI (olmamalı)'); ws.onerror = () => res('bağlanamadı (engellendi)'); }));
    // QA tur 1 maddeleri
    const f1 = await v.read('e2e-test/alt/deneme-yeni.md');
    await v.write('e2e-test/alt/deneme-yeni.md', 'otomatik 1\\n', f1.sha256);
    const f2 = await v.read('e2e-test/alt/deneme-yeni.md');
    const hOnce = (await v.history('e2e-test/alt/deneme-yeni.md')).versions.length;
    await v.write('e2e-test/alt/deneme-yeni.md', 'zorla\\n', f2.sha256, { snapshot: 'force' });
    const hSonra = (await v.history('e2e-test/alt/deneme-yeni.md')).versions.length;
    rec('QA#2 write(force) sürüm sayısı', { once: hOnce, sonra: hSonra });
    rec('QA#5 history(yeni yol) eski sürümleri içerir', await v.history('e2e-test/alt/deneme-yeni.md').then(async (h) => (await Promise.all(h.versions.map((x) => v.readVersion('e2e-test/alt/deneme-yeni.md', x.id).then((y) => y.content)))).includes('# Deneme\\n')));
    rec('QA#3a rename blocked', await v.rename('e2e-qa/hedef.md', 'e2e-qa/hedef-2.md', { updateLinks: true }));
    await v.create('e2e-qa/kod.md', 'dış [[deneme-yeni]]\\n\x60\x60\x60\\n[[deneme-yeni]]\\n\x60\x60\x60\\n| a | [[deneme-yeni\\\\|t]] |\\n');
    rec('QA#3b rename sonucu', await v.rename('e2e-test/alt/deneme-yeni.md', 'e2e-test/alt/deneme-son.md', { updateLinks: true }));
    rec('QA#4 kod/tablo', (await v.read('e2e-qa/kod.md')).content);
    rec('QA#8 izinsiz read/write', { readOnly: (await v.read('e2e-qa/izinsiz.md')).readOnly, write: (await v.write('e2e-qa/izinsiz.md', 'x', (await v.read('e2e-qa/izinsiz.md')).sha256)).code });
    const t0 = Date.now();   // son kasa değişikliği bu andan önce oldu
    while (!graphTimes.some((x) => x > t0) && Date.now() - t0 < 25000) await new Promise((r) => setTimeout(r, 200));
    const after = graphTimes.filter((x) => x > t0);
    rec('graph.onUpdated', { toplam: graphTimes.length, sonYazmadanSonra: after.length, gecikme_ms: after.length ? after[0] - t0 : null });
    rec('onChange', { n: events.length, örnek: events.slice(0, 8) });
    off1(); off2();
    return out;
  })()`;
  let lines;
  try {
    lines = await win.webContents.executeJavaScript(script);
  } finally {
    fs.chmodSync(path.join(qa, 'kilitli-baglanti.md'), 0o644);
    fs.chmodSync(path.join(qa, 'izinsiz.md'), 0o644);
  }
  for (const l of lines) log('öz-test', l);
  log('öz-test bitti');
}

// GALAKSI_OZTEST_KAPANIS=1|2 iken: kısayollar ve kapanış el sıkışması. Uygulamayı kapatarak biter
// (1: Ctrl+Q ile onaylı çıkış, 2: yanıtsız dinleyicide ikinci kapatma denemesiyle zorla kapatma).
async function runLifecycle({ win, log, reloadUi, getListeners, testHooks, timeoutDialog }) {
  const wc = win.webContents;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => wc.executeJavaScript(code);
  const key = (k, mods) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers: mods });
    wc.sendInputEvent({ type: 'char', keyCode: k, modifiers: mods });
    wc.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers: mods });
  };
  const loaded = () => new Promise((r) => wc.once('did-finish-load', r));
  log('kapanış-test: başlangıç dinleyici sayısı', getListeners());
  win.show(); win.focus();
  await sleep(300);

  // 1) Ctrl+W pencereyi kapatmaz, sayfaya ulaşır
  await js(`window.__keys = []; window.addEventListener('keydown', (e) => window.__keys.push((e.ctrlKey ? 'Ctrl+' : '') + e.key.toLowerCase()), true); 1`);
  key('W', ['control']);
  await sleep(1000);
  log('kapanış-test Ctrl+W: pencere açık =', !win.isDestroyed(), '| sayfa gördü =', JSON.stringify(await js('window.__keys')));

  // 1b) Ctrl+R: yalnız yeniden tarama (graph:updated), sayfa yeniden yüklenmez
  let navs = 0;
  const onNav = (d) => { if (d.isMainFrame && !d.isSameDocument) navs++; };
  wc.on('did-start-navigation', onNav);
  await js(`window.__gu = 0; window.__guOff = window.galaksi.graph.onUpdated(() => window.__gu++); window.__isaret = 'ayni-sayfa'; 1`);
  key('R', ['control']);
  const t0 = Date.now();
  while ((await js('window.__gu || 0')) === 0 && Date.now() - t0 < 8000) await sleep(100);
  log('kapanış-test Ctrl+R: graph:updated =', await js('window.__gu'), '| sayfa yeniden yüklendi =', navs > 0,
    '| sayfa durumu =', await js('window.__isaret'), `| ${Date.now() - t0} ms`);
  wc.off('did-start-navigation', onNav);
  await js('window.__guOff(); 1');

  // 2) false dalı: kapatma iptal
  await js(`window.__lcR = []; window.__off = window.galaksi.lifecycle.onBeforeClose((n) => { window.__lcR.push(n); return Promise.resolve(false); }); 1`);
  await sleep(200);
  win.close();
  await sleep(1500);
  log('kapanış-test false: pencere açık =', !win.isDestroyed(), '| sorulan nedenler =', JSON.stringify(await js('window.__lcR')));
  await js('window.__off(); 1');
  await sleep(2500);                                   // zorla-kapatma penceresinin dışına çık

  // 3) true dalı: arayüz yenileme
  await js(`window.galaksi.lifecycle.onBeforeClose((n) => { console.log('neden', n); return true; }); 1`);
  await sleep(200);
  let t = Date.now();
  let p = loaded();
  const ok = await reloadUi();
  await p;
  log(`kapanış-test true: reloadUi=${ok}, sayfa yeniden yüklendi (${Date.now() - t} ms)`);

  // 4) zaman aşımı dalı: yanıt vermeyen dinleyici → 10 sn sonra iletişim kutusu
  //    gerçek kutu açılıyor mu (1,5 sn sonra programla kapatılır = Bekle)
  {
    const ac = new AbortController();
    const t1 = Date.now();
    setTimeout(() => ac.abort(), 1500);
    const resp = await timeoutDialog('close', ac.signal);
    log(`kapanış-test gerçek iletişim kutusu: yanıt=${resp} (0=Bekle), açık kaldığı süre=${Date.now() - t1} ms`);
  }
  await sleep(500);
  await js(`window.galaksi.lifecycle.onBeforeClose(() => new Promise(() => {})); 1`);
  await sleep(200);
  const answers = [0, 1];                               // önce Bekle, sonra Yine de kapat
  const dialogTimes = [];
  testHooks.dialog = async () => { dialogTimes.push(Date.now()); return answers.shift(); };
  t = Date.now();
  p = loaded();
  const ok2 = await reloadUi();
  await p;
  testHooks.dialog = null;
  log(`kapanış-test zaman aşımı: kutu ${dialogTimes.map((x) => x - t + ' ms').join(', ')} anlarında soruldu (Bekle, Yine de kapat); reloadUi=${ok2}; ${Date.now() - t} ms sonra yeniden yüklendi`);
  await sleep(500);

  if (process.env.GALAKSI_OZTEST_KAPANIS === '3') {
    // 5c) SIGTERM: kutu açılmadan en çok 10 sn bekleyip çıkış
    await js(`window.galaksi.lifecycle.onBeforeClose(() => new Promise(() => {})); 1`);
    await sleep(200);
    testHooks.dialog = async () => { log('HATA: SIGTERM yolunda iletişim kutusu açıldı'); return 1; };
    log('kapanış-test SIGTERM gönderiliyor (yanıtsız dinleyici); t=' + Date.now());
    process.kill(process.pid, 'SIGTERM');
    return;
  }
  if (process.env.GALAKSI_OZTEST_KAPANIS === '2') {
    // 5b) zorla kapatma: yanıtsız dinleyici + 2 sn içinde ikinci deneme
    await js(`window.galaksi.lifecycle.onBeforeClose(() => new Promise(() => {})); 1`);
    await sleep(200);
    log('kapanış-test zorla: iki kapatma denemesi (500 ms arayla)');
    win.close();
    await sleep(500);
    win.close();
  } else {
    // 5a) Ctrl+Q: onaylı çıkış (neden=quit)
    await js(`window.galaksi.lifecycle.onBeforeClose((n) => true); 1`);
    await sleep(200);
    win.focus(); wc.focus();
    await sleep(300);
    log('kapanış-test Ctrl+Q gönderiliyor');
    key('Q', ['control']);
  }
}

module.exports = { run, runLifecycle };
