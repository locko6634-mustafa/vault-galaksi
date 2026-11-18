# İkinci Beyin — Not Çalışma Alanı Sözleşmesi (Obsidian'ın yerine)

Kullanıcı kararı: bu uygulama Obsidian'ın yerini alacak. Notlar uygulama içinden
okunur, yazılır, oluşturulur, yeniden adlandırılır, taşınır ve silinir. Galaksi ana
ekran olarak kalır; not çalışma alanı onun üstüne açılır. Önce `SOZLESME.md`'yi oku
(görsel dil, veri şeması, sahne API'si). Arayüz dili Türkçe.

Kullanıcının Obsidian'da açık olan çekirdek özellikleri (hedef kapsam): dosya gezgini,
genel arama, hızlı geçiş, grafik, geri bağlantılar, giden bağlantılar, etiket paneli,
özellikler (frontmatter), sayfa önizleme, günlük notlar, şablonlar, not birleştirici,
komut paleti, durum çubuğu, yer imleri, ana hat, sözcük sayısı, dosya kurtarma.
Ayarları: satır numarası açık, başlık/girinti katlama açık, okunabilir satır uzunluğu kapalı.

**Kapsam dışı (bu sürümde yok):** topluluk eklentileri, tema/snippet sistemi, Sync,
Publish, Bases, canvas düzenleme (`.canvas` yalnız salt okunur önizleme ya da "desteklenmiyor"
ekranı), WYSIWYG canlı önizleme (yerine: Kaynak / Okuma / Yan yana kipleri), mobil.

## EN ÖNEMLİ KISIT — veri güvenliği
- Gerçek kasa `/home/mustafaayverdi/Masaüstü/Vault` kullanıcının tek hafızasıdır.
  **Geliştirme ve testte gerçek kasaya ASLA yazma/silme/yeniden adlandırma yapma.**
  Her yazar kendi kopyasını kullanır: `test-kasa/<rol>/` (gitignore'da). Kopyayı
  `rsync -a --exclude .git --exclude '.beyin-note-write' ~/Masaüstü/Vault/ test-kasa/<rol>/`
  ile üret; uygulamayı `GALAKSI_VAULT=<kopya yolu>` ile başlat. Gerçek kasa yalnız okunabilir.
- Silme her zaman sistem çöp kutusuna (`shell.trashItem`), kalıcı silme yok.
- Her üzerine yazmadan önce kurtarma anlık görüntüsü (aşağıda).
- Test hilesi yok; denemediğin şeyi "çalışıyor" diye yazma.

## Dosya sahipliği
| Yazar | Dosyalar |
| :--- | :--- |
| KABUK | `electron/**`, `package.json`, `package-lock.json`, `tools/bundle-vendor.mjs`, `vendor/**`, `galaksi.sh`, `.gitignore` |
| ÇALIŞMA ALANI | `index.html`, `css/**`, `js/app.js`, `js/ui/**`, `js/notes/*.js` (kök), `js/notes/core/**`, `js/notes/shell/**`, `js/notes/panels/**`, `js/notes/commands/**` |
| EDİTÖR | `js/notes/editor/**`, `js/notes/reading/**`, `css/notes/editor.css`, `css/notes/reading.css` |

`tools/build_graph.py` ve `js/scene/**` başka yazarlarda; dokunma. Sahneye yeni eklenen
API: `setActive(bool)`, `setLowPower(bool)`, `setData(data)` (yoksa `?.` ile çağır).

## KABUK: paketler ve `vendor/`
`npm install` yalnız şu paketler için serbest: `codemirror`, `@codemirror/state`,
`@codemirror/view`, `@codemirror/commands`, `@codemirror/language`, `@codemirror/search`,
`@codemirror/autocomplete`, `@codemirror/lang-markdown`, `@lezer/highlight`,
`markdown-it`, `dompurify`, ve geliştirme için `esbuild`. **İlk iş olarak** kur ve
`tools/bundle-vendor.mjs` ile iki ESM paketi üret (diğer yazarlar bunları bekliyor):
- `vendor/cm.js` — yukarıdaki CodeMirror/Lezer paketlerinin tüm dışa aktarımları,
  ad alanlarıyla: `export * as state`, `view`, `commands`, `language`, `search`,
  `autocomplete`, `markdown` (lang-markdown), `highlight` (@lezer/highlight) ve
  `basicSetup`, `minimalSetup` (codemirror).
- `vendor/md.js` — `export { MarkdownIt, DOMPurify }`.
Küçültülmüş, kaynak haritasız. `npm run vendor` betiği. Paketler yalnız not çalışma
alanı ilk açıldığında dinamik `import()` ile yüklenir (açılışı ağırlaştırmaz).

## KABUK: preload API — `window.galaksi`
Tüm yollar kasa köküne göreli POSIX yoludur (`knowledge/concepts/x.md`). Hepsi Promise.
Hata: `{ ok:false, code, message }` (`code`: `conflict`, `exists`, `not-found`,
`forbidden`, `read-only`, `invalid`, `io`). Başarı: `{ ok:true, ... }`.

```
vault.info()                → { root, name, readOnlyGlobs:[…] }
vault.tree()                → { entries:[ { path, name, type:'dir'|'file', ext, size, mtime } ] }  // gizli (.*) ve node_modules hariç, sıralı
vault.read(path)            → { content, sha256, mtime, readOnly }          // metin dosyaları (md, txt, canvas, json, py, sh…), ≤ 5 MB
vault.write(path, content, expectedSha256)
                            → { sha256, mtime } | conflict → { current:{ content, sha256, mtime } }
                              // expectedSha256 === null ⇒ yalnız yeni dosya (varsa `exists`)
vault.create(path, content?)→ { path, sha256, mtime }                         // ara klasörleri açar; varsa `exists`
vault.mkdir(path)           → { path }
vault.rename(from, to, { updateLinks })   // dosya ya da klasör; taşıma dahil
                            → { path, updatedFiles:[paths] }                 // updateLinks: kasadaki [[eski]] / [[eski|x]] / [[eski#y]] / ![[eski]] başvurularını yeni ada çevirir
vault.duplicate(path)       → { path }
vault.trash(path)           → { }                                             // dosya ya da klasör → sistem çöp kutusu
vault.search(query, { caseSensitive=false, wholeWord=false, regex=false, limit=200 })
                            → { results:[ { path, title, matches:[ { line, col, length, text } ] } ], truncated }
vault.history(path)         → { versions:[ { id, time, size } ] }             // dosya kurtarma
vault.readVersion(path, id) → { content }
vault.showInFolder(path), vault.fileUrl(path) → 'app://galaksi/kasa/<kodlanmış yol>'  // görsel/ek için salt okunur
vault.onChange(cb)          → aboneliği kaldıran işlev; cb({ type:'add'|'change'|'unlink'|'rename', path, own:boolean })
graph.onUpdated(cb)         → graph.json yeniden üretildiğinde cb()          // renderer yeniden fetch edip scene.setData çağırır
settings.get() → nesne,  settings.set(yama) → nesne                           // ~/.config/ikinci-beyin/ayarlar.json
openExternal(url), rebuild()                                                   // mevcut
```

Kurallar (KABUK uygular, testle kanıtlar):
- Yol güvenliği: normalleştir; mutlak yol, `..`, NUL, `.` ile başlayan parça (`.git`,
  `.obsidian`, `.agents`, `.claude`, `.kiro`, `.beyin-note-write`…), kök dışına çıkan
  symlink → `forbidden`. Okuma da dahil.
- Salt okunur (yazma/yeniden adlandırma/silme → `read-only`): `receipts/**`,
  `daily/v3/**`, `knowledge/v3/**`, `beyin.py`, kökteki `*.sh` / `*.desktop`,
  `AGENTS.md`, `CLAUDE.md`. (Bunlar ajan/araç tarafından üretilir.)
- Yazma atomik: aynı klasörde geçici dosya + `rename`; içerik baytı baytına verilen
  dizge (UTF-8, satır sonu/BOM dönüştürme yok). `expectedSha256` diskteki ile
  uyuşmazsa yazma yapılmaz → `conflict`.
- Dosya kurtarma: her üzerine yazma, yeniden adlandırma ve çöpe atmadan ÖNCE eski
  içerik `~/.config/ikinci-beyin/kurtarma/<yol-özeti>/<zaman>.md` olarak saklanır
  (aynı dosya için en az 5 dk aralık ya da içerik farkı; dosya başına son 20 sürüm,
  30 günden eski temizlenir).
- İzleme: `fs.watch(root, { recursive:true })`, yoklama (polling) yok; olaylar 150 ms
  toplanır; uygulamanın kendi yazdıkları `own:true`.
- Kasa değişince (kendi yazması ya da dış değişiklik) 2 sn sessizlikten sonra
  `build_graph.py` arka planda çalışır → `graph.onUpdated`. Aynı anda tek çalıştırma.
- Açılış: mevcut `data/graph.json` varsa pencere HEMEN yüklenir; `build_graph.py`
  arka planda çalışır ve bitince `graph.onUpdated` (bugünkü "önce tara sonra aç" kalkar).
- Kasa kökü: `GALAKSI_VAULT` ortam değişkeni > `ayarlar.json` `vaultPath` > `~/Masaüstü/Vault`.
  `build_graph.py` de aynı kökle çağrılır.
- `app://galaksi/kasa/<yol>`: yalnız görsel/ses/pdf uzantıları, aynı yol güvenliği.
- Bellek/işlemci: pencere gizli/simge durumundayken arka plan işi yok
  (`backgroundThrottling` açık kalır); gereksiz Chromium özellikleri kapalı; tek renderer.

## Renderer mimarisi
```
js/notes/index.js            ÇALIŞMA ALANI  — export async function openWorkspace(opts) / closeWorkspace(); tembel yüklenir
js/notes/core/               ÇALIŞMA ALANI  — kasa dizini (bellek içi)
js/notes/shell/              ÇALIŞMA ALANI  — yerleşim, sekmeler, kenar çubukları, durum çubuğu
js/notes/panels/             ÇALIŞMA ALANI  — dosya ağacı, arama, etiketler, yer imleri, geri/giden bağlantılar, ana hat
js/notes/commands/           ÇALIŞMA ALANI  — komut kaydı, kısayollar, hızlı geçiş, komut paleti, şablon, günlük not
js/notes/editor/index.js     EDİTÖR         — export function createNoteView(container, ctx) → view
js/notes/reading/index.js    EDİTÖR         — export function renderMarkdown(target, source, ctx, opts)
```

### `core` (ÇALIŞMA ALANI sağlar, EDİTÖR `ctx` üzerinden kullanır)
```
ctx.vault                         // window.galaksi.vault (tarayıcıda yoksa bellek içi sahte)
ctx.notes()                       → [ { path, title, aliases, tags, mtime } ]      // tüm .md
ctx.resolveLink(target, fromPath) → path | null      // Obsidian kuralı: tam yol > en kısa benzersiz ad; .md'siz; büyük/küçük harf duyarsız
ctx.linkTextFor(path, fromPath)   → '[[…]]' içine yazılacak en kısa benzersiz ad
ctx.backlinks(path)               → [ { path, line, text } ]
ctx.tags()                        → [ { tag, count } ]
ctx.openNote(pathOrTarget, { newTab, line, heading, createIfMissing })
ctx.templates()                   → [ { path, name } ]
ctx.settings                      // { fontSize, lineNumbers, readableLineLength, spellcheck, autosaveMs, … } + ctx.onSettings(cb)
ctx.registerCommand({ id, title, keys, run })       // EDİTÖR kendi komutlarını buraya kaydeder
```

### `createNoteView(container, ctx)` → view (EDİTÖR)
```
view.open(path, { line, heading })      // içeriği ctx.vault.read ile yükler
view.path, view.isDirty(), view.save()  // save → Promise; çakışmayı kendi içinde çözer
view.setMode('source'|'reading'|'split'), view.mode
view.focus(), view.getSelection(), view.replaceSelection(text), view.insertAtCursor(text)
view.scrollToHeading(text | line)
view.stats()                            → { words, chars, line, col }
view.outline()                          → [ { level, text, line } ]
view.onChange(cb) / onDirty(cb) / onStats(cb) / onOutline(cb)
view.externalChange(event)              // vault.onChange'ten: kirli değilse sessizce yeniden yükle, kirliyse çakışma şeridi
view.rename(newPath)                    // dosya taşındı
view.destroy()
```
EDİTÖR kapsamı: CodeMirror 6 kaynak editörü (markdown renklendirme, satır numarası,
başlık/girinti katlama, `[[` ile wikilink ve `#` ile etiket tamamlama, liste/onay kutusu
devamı, Ctrl+B/I/K, dosya içi bul/değiştir, geri al geçmişi, Türkçe yazım denetimi ayara
bağlı), otomatik kayıt (yazma durduktan `autosaveMs` sonra, odak kaybında, sekme
değişiminde, kapanışta), çakışma şeridi ("Diskteki sürümü yükle" / "Benimkini kaydet"),
salt okunur dosyada düzenleme kapalı + bilgi şeridi. Okuma görünümü: markdown-it +
DOMPurify; wikilink (çözülmeyen soluk; tıkla → `ctx.openNote`, Ctrl+tıkla yeni sekme),
`![[not]]` ve görsel gömme (`vault.fileUrl`), callout (`> [!note]`), tıklanabilir görev
kutuları (kaynağa yazar), tablo, kod bloğu, dipnot, `#etiket`, frontmatter "Özellikler"
kutusu (JSON ya da YAML benzeri), wikilink üstünde sayfa önizleme balonu. Yan yana kipte
kaydırma eşlemesi.

ÇALIŞMA ALANI kapsamı: Obsidian yerleşimi, uygulamanın koyu cam görsel dilinde
(SOZLESME.md + `css/tokens.css`): sol kenar çubuğu (Dosyalar: klasör ağacı, yeni not /
yeni klasör, sağ tık menüsü: yeniden adlandır, taşı, çoğalt, sil, dosya yöneticisinde
göster, yolu kopyala; sürükle-bırak taşıma · Arama · Etiketler · Yer imleri), ortada
sekmeli editör alanı (yeniden sırala, orta tıkla kapat, kirli işareti, Alt+←/→ geçmiş),
sağ kenar çubuğu (Geri bağlantılar bağlam satırıyla, Giden bağlantılar, Ana hat,
"Galakside göster"), durum çubuğu (sözcük/karakter, satır:sütun, kayıt durumu, kip).
Komutlar ve kısayollar: hızlı geçiş Ctrl+O (bulanık arama; Shift+Enter ile yeni not),
komut paleti Ctrl+P, yeni not Ctrl+N, genel arama Ctrl+Shift+F, sekme kapat Ctrl+W,
kip değiştir Ctrl+E, günlük not, şablon ekle (`📋 Templates/`, `{{date}}` `{{time}}`
`{{title}}`), seçimi yeni nota çıkar, notu başka nota birleştir, yer imi ekle/kaldır,
dosya kurtarma (sürüm listesi + geri yükle), ayarlar penceresi (kasa yolu, günlük not
klasörü ve biçimi, yazı boyutu, satır numarası, okunabilir satır uzunluğu, yazım
denetimi, otomatik kayıt gecikmesi, düşük güç modu). Silme ve link güncelleyen yeniden
adlandırma için onay penceresi (yerel `<dialog>`). Oturum durumu (açık sekmeler, kenar
çubuğu genişlikleri, yer imleri) `settings` ile saklanır.

Galaksi ile bağ: üstte "Notlar" hapı ve Ctrl+O çalışma alanını açar; yıldız ayrıntı
panelindeki "Obsidian'da aç" düğmesi "Notu aç" olur (çalışma alanında o notu açar);
çalışma alanı açıkken `scene.setActive(false)`, kapanınca `true`; `graph.onUpdated` →
graph.json yeniden çekilir → `scene.setData`, pano/karşılama verisi yenilenir.
Esc ya da "Galaksi" düğmesi galaksiye döner (kirli sekmeler önce kaydedilir).

## Performans (herkes için)
Uygulama hafif olmalı: açılışta editör paketi yüklenmez; boşta ve pencere gizliyken
zamanlayıcı/animasyon/yoklama yok; liste ve ağaç güncellemeleri artımlı (her tuşta tüm
ağacı yeniden kurma yok); arama ve dizin işlemleri ana iş parçacığını > 50 ms kilitlemez;
yazarken tuş gecikmesi hissedilmez (büyük notlarda da); dinleyiciler `destroy`'da kaldırılır.

## Frontend standartları
Vanilla ES Modules, global yok, inline handler yok, veri `textContent` ile (okuma
görünümü HTML'i yalnız DOMPurify'dan geçerek), `:root` tokenları, yerel `<dialog>`,
görünür `:focus-visible`, tam klavye erişimi, `prefers-reduced-motion`.
