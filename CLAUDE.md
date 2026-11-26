# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

**İkinci Beyin (vault-galaksi)**

Obsidian kasasını (Vault) kara delik merkezli, hacimli 3B bir galaksi olarak gösteren ve
notları uygulama içinden okuyup düzenleyen Electron masaüstü uygulaması. Obsidian'ın yerini
alması hedefleniyor. Arayüz dili Türkçe (Türkçe karakterler eksiksiz); kullanıcıyla iletişim Türkçe.

## En önemli kural: gerçek kasa

- Gerçek kasa `C:\Users\Mustafa\Desktop\Vault` kullanıcının tek hafızasıdır. **Geliştirme ve testte oraya
  asla yazma, silme ya da yeniden adlandırma yapma.** Kopya ile çalış:
  ```powershell
  robocopy "$HOME\Desktop\Vault" "test-kasa\<ad>" /E /XD .git .beyin-note-write
  $env:GALAKSI_VAULT="$PWD\test-kasa\<ad>"; $env:GALAKSI_USERDATA="$PWD\test-kasa\<ad>-userdata"; .\galaksi.ps1
  ```
- Silme her zaman sistem çöp kutusuna (`shell.trashItem`); kalıcı silme yok.
- `data/`, `referans/`, `tanitim/`, `test-kasa/` kişisel içerik taşır, `.gitignore`'dadır; commit etme.
- Sır/token okuma-yazma yok. Denemediğin şeyi "çalışıyor" diye raporlama.

## Komutlar (`package.json`)

| Komut | İş |
| :--- | :--- |
| `npm start` | Electron uygulamasını açar (`.\galaksi.ps1` aynı işi her dizinden yapar). |
| `npm test` | Dosya katmanı (`electron/kasa.test.mjs`) ve editör (`js/notes/editor/*.test.mjs`) testleri (`node --test`). Tek dosya: `node --test electron/kasa.test.mjs`; tek test: `node --test --test-name-pattern "<ad>" <dosya>`. |
| `npm run graph` | `tools/build_graph.py` ile `data/graph.json` üretir (yalnız okur, stdlib Python). |
| `npm run vendor` | `vendor/cm.js` ve `vendor/md.js` paketlerini esbuild ile yeniden üretir. |
| `KUR-WINDOWS.bat` | Masaüstü/Başlat menüsü kurulumu: Windows tek tık kurulum (`windows/kurulum.ps1`): Node/Python'u kurar, `%LOCALAPPDATA%\IkinciBeyin`'e kopyalar, Obsidian kasasını bulur, isteğe bağlı başlangıç düzenini (`sablon/`, var olan dosyaya dokunmaz) ekler, `vaultPath`/`pythonPath`/`userName` ayarını yazar, kısayol açar. Paket: `git archive --format=zip -o ikinci-beyin.zip HEAD`. |
| `ORNEK-NOTLARI-TEMIZLE.bat` | `windows/ornekleri-temizle.ps1`: kurulumun eklediği, içeriği değişmemiş örnek notları (`%APPDATA%\ikinci-beyin\ornek-notlar.json` kaydı, SHA-256) Geri Dönüşüm Kutusu'na atar; düzenlenenleri sormadan silmez. |

Tarayıcıda geliştirme: proje kökünü `py -3 -m http.server 8765 --bind 127.0.0.1` ile sun,
`http://127.0.0.1:8765/` aç. Bu yolda `window.galaksi` yoktur; not çalışma alanı bellek içi
sahte kasa (`js/notes/core/mock-vault.js`) kullanır. Bileşen denemeleri: `js/scene/_dev/test.html`,
`js/notes/editor/_dev/test.html`.

Ortam değişkenleri: `GALAKSI_VAULT` (kasa kökü), `GALAKSI_USERDATA` (profil klasörü),
`GALAKSI_DEBUG=1` (`electron/ozTest.js` uçtan uca öz-testi; gerçek kasada çalışmaz),
`GALAKSI_OZTEST_KAPANIS=1|2|3` (kapanış senaryoları).

## Yapı

```
electron/        Ana süreç: app:// protokolü, IPC, ayarlar, kasa dosya katmanı (kasa.js)
tools/           build_graph.py (Vault → graph.json), bundle-vendor.mjs
index.html       importmap ("three" → node_modules) + js/app.js
js/app.js        Arayüzün giriş noktası; sahneyi, panelleri ve not çalışma alanını bağlar
js/scene/        three.js galaksi: yıldızlar, kara delik, kuyruklu yıldızlar, etiketler (gx- önekli DOM)
js/ui/           HUD, karşılama paneli, pano ("Ana Sayfa"), sayfalar çekmecesi, ayrıntı paneli
js/notes/        Not çalışma alanı (tembel yüklenir): core, shell, panels, commands, editor, reading
css/             tokens.css (:root tokenları) + bileşen stilleri
vendor/          Üretilmiş CodeMirror 6 ve markdown-it/DOMPurify ESM paketleri (elle düzenleme)
```

Veri akışı: Electron'da graf `<userData>/graph.json` (Windows: `%APPDATA%\ikinci-beyin`, `GALAKSI_USERDATA` ile değişir) dosyasında tutulur ve
renderer'a `app://galaksi/data/graph.json` olarak sunulur; projedeki `data/graph.json` yalnız
tarayıcı geliştirme yolu içindir. Açılışta mevcut graf hemen yüklenir, `build_graph.py` arka
planda çalışır. Kasa değişince 2 sn sessizlikten sonra graf yeniden üretilir →
`graph.onUpdated` → `scene.setData(...)` ve paneller yeniden kurulur.

Veri modeli: **sayfa** = bir not, **fikir** = sayfanın H2/H3 bölümü (yıldız), **grup** =
klasör/kategori (`kernel`, `kavram`, `baglanti`, `bilgi`, `gorev`, `proje`, `gunluk`, `kayit`,
`firsat`, `kok`). Karşılama özeti `🔮 850-Companion/Brifing.md` notundan gelir.

## Sözleşmeler (değiştirirsen çağıranları da güncelle)

**Sahne API'si** — `createGalaxy(container, data, callbacks) → api` (`js/scene/index.js`)
- callbacks (isteğe bağlı): `onPageClick(pageId, ideaIndex)`, `onGroupFocus(key|null)`,
  `onHome()` (kara delik altındaki "Ana Sayfa" hapı; verilmezse `reset()`), `onInteract()`, `onFps(fps)`.
- api: `focusGroup`, `focusPage`, `reset`, `zoom`, `setPaused`/`isPaused`, `resize`, `dispose`,
  `setActive(bool)`, `setLowPower(bool)`, `setData(data)`. Yeni yöntemleri `?.` ile çağır.
- `setData` etiket katmanını yeniden yaratır: konum önbelleği tutan her öğenin önbelleğini
  orada sıfırla (aksi halde öğe sol üst köşede kalır).

**Preload API** — `window.galaksi` (`electron/preload.js`, `electron/ipc.js`)
- Yollar kasa köküne göreli POSIX yolu; hepsi Promise. Hata `{ ok:false, code, message }`
  (`conflict`, `exists`, `not-found`, `forbidden`, `read-only`, `invalid`, `io`).
- `vault.info/tree/read/write/create/mkdir/rename/duplicate/trash/search/history/readVersion/showInFolder/fileUrl/onChange`,
  `graph.onUpdated`, `settings.get/set`, `openExternal`, `rebuild`.
- `vault.write(path, content, expectedSha256)`: sha uyuşmazsa yazmaz → `conflict`;
  `expectedSha256 === null` yalnız yeni dosya.

**Dosya katmanı kuralları** (`electron/kasa.js`, testleri `kasa.test.mjs`)
- Yol güvenliği: mutlak yol, `..`, NUL, `.` ile başlayan parça, kök dışına çıkan symlink → `forbidden` (okuma dahil).
- Salt okunur: `receipts/**`, `daily/v3/**`, `knowledge/v3/**`, `beyin.py`, kökteki `*.sh`/`*.desktop`, `AGENTS.md`, `CLAUDE.md`.
- Yazma atomik (geçici dosya + `rename`), bayt bayt (satır sonu/BOM dönüştürme yok).
- Her üzerine yazma, yeniden adlandırma ve çöpe atmadan önce `<userData>/kurtarma/` altına sürüm.
- İzleme `fs.watch` ile; yoklama (polling) yok.

## Kod kuralları

- Vanilla ES Modules; framework, global değişken ve inline handler yok. DOM'a veri `textContent` ile;
  okuma görünümünde HTML yalnız DOMPurify'dan geçerek.
- Uygulama internetsiz açılmalı: CDN yok, yazı tipi yerel Inter. Yeni bağımlılık eklemeden önce sor.
- Hafiflik: açılışta editör paketi yüklenmez; boşta ve pencere gizliyken zamanlayıcı/animasyon yok;
  güncellemeler artımlı; ana iş parçacığı > 50 ms kilitlenmez; dinleyiciler `destroy`'da kaldırılır.
- Erişilebilirlik: yerel `<dialog>`, görünür `:focus-visible`, tam klavye erişimi, `prefers-reduced-motion`.
- Renkler ve ölçüler `css/tokens.css` tokenlarından.
- Görsel dil bir referans videoya birebir bağlı (ince disk değil, **hacimli 3B** galaksi kullanıcı kararı).
  Görsel değişiklikte kendi yorumunu katma; kullanıcı referans verirse önce onu kare kare incele.

## Teslim

- Değişiklikten önce `git status --short --branch`; kullanıcının değişikliklerine dokunma.
- Doğrulama: `npm test`; arayüz değişikliğinde tarayıcıda (http.server) dene ve
  Electron'da denenmediyse bunu açıkça söyle.
- Dosyaları açık yollarla stage et (`git add .`/`-A` yok); doğrulama geçince `main` dalına commit + push.
- Kasada iş biterse karar ve durum notu Vault'taki `knowledge/concepts/vault-galaksi.md` dosyasında tutulur.
