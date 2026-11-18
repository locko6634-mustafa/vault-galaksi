# Vault Galaksi v2 — Ortak Sözleşme

Hedef: `referans/` klasöründeki 10 karede görülen "Second Brain - 3D map" masaüstü
uygulamasının **birebir görsel dili ve akışı**, Mustafa'nın Vault verisiyle ve Türkçe
arayüzle. Kendi yorumunu katma; kareler ne gösteriyorsa onu üret. Önce karelerin
hepsini `Read` ile aç.

Kareler (1456x819, videodan):
- `01` uygulama penceresi açılışı (siyah, başlık "Second Brain - 3D map").
- `02`, `03` karşılama paneli (sol), galaksi genel görünümü, kara delik, kuyruklu yıldız yayları.
- `04` galaksi diski tam yandan (disk ince, düz).
- `05` genel görünüm + yıldız üstünde tooltip ("Ideas being researched").
- `06`, `07` grup odak görünümü (sol üstte "← Grup adı" hapı, diğer gruplar sönmüş).
- `08` kara delik yakın, eğik açı (mercekli disk).
- `09`, `10` "Home" panosu (modal).

## Dosya sahipliği (başkasının dosyasına dokunma)

| Yazar | Sahip olduğu dosyalar |
| :--- | :--- |
| VERİ+KABUK | `tools/build_graph.py`, `electron/**`, `package.json` (yalnız `main`, `scripts`, `name`, `productName`, `description` alanları), `galaksi.sh`, `assets/icon.*`, `kur.sh`, `*.desktop` |
| SAHNE | `js/scene/**` |
| ARAYÜZ | `index.html`, `css/**`, `js/app.js`, `js/ui/**` |

Eski `js/galaksi.js` kullanılmayacak; ARAYÜZ yazarı siler. `node_modules/` hazır
(`three@0.187`, `@fontsource-variable/inter`, `electron@45`); yeni bağımlılık ekleme,
CDN kullanma (uygulama internetsiz açılmalı).

## Veri sözleşmesi: `data/graph.json`

Videodaki model: **sayfa** = bir not; **fikir** = sayfanın bir bölümü (yıldız);
bir sayfanın fikirleri küçük bir takımyıldız oluşturur; **grup** = klasör/kategori.

```jsonc
{
  "version": 2,
  "generated": "2026-11-18T15:36:00+00:00",   // ISO, UTC
  "vault": "Vault",                            // obsidian:// için kasa adı
  "user": "Mustafa",
  "groups": [                                   // fikir sayısına göre azalan
    { "key": "kavram", "label": "Kavramlar", "pages": 23, "ideas": 180 }
  ],
  "pages": [
    {
      "id": "knowledge/concepts/randevu-paneli",  // .md'siz göreli yol
      "title": "…", "group": "kavram", "path": "knowledge/concepts/randevu-paneli.md",
      "created": "2026-11-10", "updated": "2026-11-18",   // YYYY-MM-DD
      "excerpt": "ilk ~320 karakter düz metin",
      "degree": 22,                                 // sayfa düzeyi bağlantı sayısı
      "ideas": [ { "title": "Bölüm başlığı", "excerpt": "~160 karakter" } ]  // en az 1
    }
  ],
  "links": [ { "source": "<page id>", "target": "<page id>" } ],  // yönsüz, tekil
  "home": {
    "lastSession": { "date": "2026-11-18", "label": "vault-galaksi" },  // Last-Session.md en üst kart
    "daysSince": 0,                         // generated ile son kart tarihi arası gün
    "summary": "Son 1-3 oturum kartının 'Yapılanlar' metninden düz, markdown'sız 350-600 karakterlik özet",
    "comingUp": [ { "date": "2026-11-20", "overdue": false, "title": "…", "page": "<page id>" } ], // en çok 4, tarihe göre
    "counts": { "updated": 12, "created": 8, "records": 14 }   // son 7 gün: güncellenen sayfa, yeni sayfa, receipt
  },
  "stats": {
    "pages": 170, "ideas": 800, "links": 643, "updatedWeek": 15,
    "newPagesWeek": 11,
    "ideasPerPage": 4.7, "linksPerPage": 3.8, "updatedWeekPct": 9,
    "spark": {                               // her biri eski→yeni
      "pages": [0,0,1,3,40,170],             // son 6 haftada kümülatif sayfa
      "ideas": [..6..], "links": [..6..],
      "updated": [..7..]                     // son 7 gün, gün başına güncellenen sayfa
    },
    "updatedPerDay": [ { "date": "2026-10-20", "count": 0 } ],   // son 30 gün, eksiksiz
    "topConnected": [ { "page": "<id>", "title": "…", "degree": 71 } ],  // 6 adet
    "recent": [ { "page": "<id>", "title": "…", "group": "kavram", "updated": "2026-11-18" } ], // 8 adet, receipt hariç
    "records": [ { "page": "<id>", "title": "…", "date": "2026-11-18" } ]  // en yeni 8 receipt
  }
}
```

Grup anahtarları ve etiketleri (v1 ile aynı): `kernel` Kernel, `kavram` Kavramlar,
`baglanti` Bağlantılar, `bilgi` Bilgi, `gorev` Görevler, `proje` Projeler,
`gunluk` Günlük, `kayit` Kayıtlar, `firsat` Fırsatlar, `kok` Kök.

## Sahne ↔ Arayüz arayüzü: `js/scene/index.js`

```js
// three, importmap üzerinden çözülür: "three" ve "three/addons/"
export function createGalaxy(container, data, callbacks) → api
// container: tam ekran <div>; sahne kendi <canvas>'ını ve etiket katmanını içine kurar.
// data: graph.json nesnesi.
// callbacks (hepsi isteğe bağlı):
//   onPageClick(pageId, ideaIndex)   yıldıza tıklandı
//   onGroupFocus(groupKey | null)    grup odağına girildi / çıkıldı (null)
//   onHome()                         kara delik altındaki "Ana Sayfa" hapına tıklandı (yoksa reset())
//   onInteract()                     kullanıcı sahneyi ilk kez sürükledi/yakınlaştırdı
//   onFps(fps)                       saniyede bir
// api:
//   focusGroup(key)      kamerayı gruba uçur, diğer grupları söndür (kare 06-07)
//   focusPage(pageId)    kamerayı o sayfanın takımyıldızına uçur ve vurgula
//   reset()              genel görünüme dön (grup odağından da çıkar)
//   zoom(factor)         >1 yakınlaş, <1 uzaklaş (yumuşak)
//   setPaused(bool)      otomatik dönüşü durdur/sürdür;  isPaused()
//   resize()             kapsayıcı boyutu değişti
//   dispose()
```

Sahne şunları **kendisi** çizer: yıldızlar, çizgiler, kara delik, duman, kuyruklu
yıldızlar, grup etiketleri ("Ad" + altında "N fikir"), kara deliğin altındaki
"Ana Sayfa" hapı (tıklanınca `onHome()`; verilmediyse `reset()`), yıldız tooltip'i. Sahnenin DOM öğeleri
`gx-` önekli sınıflar kullanır ve stilini `js/scene/` içinden kendisi enjekte eder.

Arayüz şunları çizer: sol üst başlık + fps, üst orta "Ana Sayfa" hapı, sağ üst
"Sayfalar" hapı, alt orta araç çubuğu (− + ↺ ⏸ ⛶), karşılama paneli, pano modalı,
sayfalar çekmecesi, sayfa ayrıntı paneli, "← Grup adı" geri hapı.

Veri yükleme: `index.html` göreli `fetch('data/graph.json')` yapar. Aynı dosyalar hem
Electron'da (özel `app://` protokolü) hem `python3 -m http.server` altında çalışmalı.
Electron'da `window.galaksi` (preload) varsa: `window.galaksi.openExternal(url)`,
`window.galaksi.rebuild()` (Promise; Vault'u yeniden tarar), yoksa `window.open`.

## Değişmez kısıtlar
- `/home/mustafaayverdi/Masaüstü/Vault` **salt okunur**; oraya hiçbir şey yazma.
- Sır/token okuma-yazma yok; `data/` git dışı kalır.
- Test hilesi yok: çalışmayan şeyi "çalışıyor" diye raporlama.
- Arayüz dili Türkçe (Türkçe karakterler eksiksiz), yazı tipi yerel Inter.
- `git` komutu, `npm install`, ağ erişimi yok.
- Tarayıcı testinde yalnız **kendi açtığın sekmede** çalış (`tabs_create`), başka
  sekmelere dokunma; iş bitince sekmeni kapat. Sunucu: `http://127.0.0.1:8765/`
  (zaten çalışıyor, proje kökünü sunuyor).
