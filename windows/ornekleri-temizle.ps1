# İkinci Beyin - kurulumun eklediği örnek notları temizler.
# Başlat > "İkinci Beyin - Örnek notları temizle" ya da ORNEK-NOTLARI-TEMIZLE.bat ile çalışır.
# - Yalnız kurulumun yazdığı ve kaydettiği notlara bakar (%APPDATA%\ikinci-beyin\ornek-notlar.json).
# - İçeriği değişmemiş örnekler Geri Dönüşüm Kutusu'na gider; kalıcı silme yok.
# - Kullanıcının düzenlediği örnekler sorulmadan silinmez. Not şablonları (📋 Templates) kalır.
# - Boşalan klasörler kaldırılır; içinde başka not olan klasöre dokunulmaz.

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$AyarDir = Join-Path $env:APPDATA 'ikinci-beyin'
$Ayarlar = Join-Path $AyarDir 'ayarlar.json'
$Kayit = Join-Path $AyarDir 'ornek-notlar.json'

function Bilgi($metin) { Write-Host "    $metin" }

function Cope-At($yol) {
  Add-Type -AssemblyName Microsoft.VisualBasic
  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($yol,
    [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
    [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)
}

try {
  Write-Host 'İkinci Beyin - örnek notları temizleme' -ForegroundColor Green
  if (-not (Test-Path $Kayit)) { throw 'Kurulumun eklediği örnek not kaydı yok; temizlenecek bir şey bulunmadı.' }
  $vault = (Get-Content -Raw -Encoding UTF8 $Ayarlar | ConvertFrom-Json).vaultPath
  if (-not $vault -or -not (Test-Path -LiteralPath $vault)) { throw "Kasa klasörü bulunamadı: $vault" }
  $liste = @(Get-Content -Raw -Encoding UTF8 $Kayit | ConvertFrom-Json | ForEach-Object { $_ })   # PS 5.1 diziyi tek nesne verir

  $temiz = @(); $degismis = @(); $kalan = @()
  foreach ($n in $liste) {
    $yol = Join-Path $vault $n.yol
    if (-not (Test-Path -LiteralPath $yol)) { continue }      # zaten silinmiş
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $yol).Hash -eq $n.sha256) { $temiz += $n } else { $degismis += $n }
  }

  if (-not $temiz.Count -and -not $degismis.Count) {
    Remove-Item -LiteralPath $Kayit -Force
    Bilgi 'Örnek notların hepsi zaten silinmiş.'
    Read-Host 'Kapatmak için Enter' | Out-Null
    exit 0
  }

  Write-Host ''
  Bilgi "Kasa: $vault"
  if ($temiz.Count) {
    Bilgi 'Dokunulmamış örnek notlar (Geri Dönüşüm Kutusu''na gidecek):'
    $temiz | ForEach-Object { Bilgi "  - $($_.yol)" }
  }
  if ($degismis.Count) {
    Bilgi 'Düzenlediğin örnek notlar (varsayılan olarak korunur):'
    $degismis | ForEach-Object { Bilgi "  - $($_.yol)" }
  }
  Write-Host ''
  $c = Read-Host '    Dokunulmamış örnekler çöpe atılsın mı? (Enter = evet, h = vazgeç)'
  if ($c -match '^[hHnN]') { Bilgi 'Vazgeçildi, hiçbir şey silinmedi.'; Start-Sleep 2; exit 0 }
  $sil = @($temiz)
  if ($degismis.Count) {
    $c = Read-Host '    Düzenlediğin örnekler de çöpe atılsın mı? (e = evet, Enter = hayır)'
    if ($c -match '^[eEyY]') { $sil += $degismis } else { $kalan = $degismis }
  }

  $klasorler = @{}
  foreach ($n in $sil) {
    $yol = Join-Path $vault $n.yol
    Cope-At $yol
    Bilgi "Çöpe atıldı: $($n.yol)"
    $d = Split-Path -Parent $yol
    while ($d -and $d.Length -gt $vault.TrimEnd('\').Length) { $klasorler[$d] = $true; $d = Split-Path -Parent $d }
  }
  # Derinden yükseğe: boşalan klasörleri kaldır (içinde herhangi bir dosya varsa dokunma).
  foreach ($d in ($klasorler.Keys | Sort-Object Length -Descending)) {
    if ((Test-Path -LiteralPath $d) -and -not (Get-ChildItem -LiteralPath $d -Force | Select-Object -First 1)) {
      Remove-Item -LiteralPath $d -Force
    }
  }

  if ($kalan.Count) {
    [IO.File]::WriteAllText($Kayit, (ConvertTo-Json -InputObject @($kalan) -Depth 4), (New-Object Text.UTF8Encoding $false))
  } else {
    Remove-Item -LiteralPath $Kayit -Force
  }
  Write-Host ''
  Write-Host "Tamam: $($sil.Count) örnek not çöpe atıldı. Galaksi birkaç saniye içinde kendini yeniler." -ForegroundColor Green
  Read-Host 'Kapatmak için Enter' | Out-Null
  exit 0
} catch {
  Write-Host ''
  Write-Host "HATA: $($_.Exception.Message)" -ForegroundColor Red
  Read-Host 'Kapatmak için Enter' | Out-Null
  exit 1
}
