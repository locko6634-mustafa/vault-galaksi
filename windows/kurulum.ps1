# İkinci Beyin - Windows tek tık kurulum.
# KUR-WINDOWS.bat tarafından çalıştırılır. Yaptıkları:
#   1. Node.js ve Python yoksa kurar (önce winget, olmazsa resmi kurulum dosyası).
#   2. Uygulamayı %LOCALAPPDATA%\IkinciBeyin altına kopyalar, npm bağımlılıklarını kurar.
#   3. Bilgisayardaki Obsidian kasalarını (.obsidian klasörü) bulur, seçtirir.
#   4. İsteğe bağlı başlangıç düzenini (klasörler + örnek notlar) kasaya ekler.
#   5. Ayarları %APPDATA%\ikinci-beyin\ayarlar.json dosyasına yazar.
#   6. Masaüstü ve Başlat menüsüne kısayol koyar, uygulamayı açar.
# Örnek notları sonradan silmek için: Başlat > "İkinci Beyin - Örnek notları temizle".
# Tekrar çalıştırmak güvenlidir (güncelleme gibi davranır); notlara dokunmaz.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Kaynak = Split-Path -Parent $PSScriptRoot
$Hedef = Join-Path $env:LOCALAPPDATA 'IkinciBeyin'
$Ayarlar = Join-Path $env:APPDATA 'ikinci-beyin\ayarlar.json'
$UygulamaAdi = 'İkinci Beyin'

# Yedek kurulum dosyaları (winget yoksa).
$NodeMsi = 'https://nodejs.org/dist/v22.11.0/node-v22.11.0-x64.msi'
$PythonExe = 'https://www.python.org/ftp/python/3.12.7/python-3.12.7-amd64.exe'

function Adim($metin) { Write-Host ''; Write-Host "==> $metin" -ForegroundColor Cyan }
function Bilgi($metin) { Write-Host "    $metin" }

function Yolu-Tazele {
  $m = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $u = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = "$m;$u"
}

function Winget-Var {
  if (Get-Command winget -ErrorAction SilentlyContinue) { return $true }
  # Windows 10/11'de App Installer kayıtlı değilse kaydetmeyi dene.
  try {
    Add-AppxPackage -RegisterByFamilyName -MainPackage Microsoft.DesktopAppInstaller_8wekyb3d8bbwe -ErrorAction Stop
    Yolu-Tazele
  } catch {}
  return [bool](Get-Command winget -ErrorAction SilentlyContinue)
}

function Winget-Kur($id) {
  Bilgi "winget ile kuruluyor: $id"
  & winget install --id $id -e --silent --accept-source-agreements --accept-package-agreements | Out-Host
  Yolu-Tazele
}

function Indir($url) {
  $dosya = Join-Path $env:TEMP ([IO.Path]::GetFileName($url))
  Bilgi "İndiriliyor: $url"
  Invoke-WebRequest -Uri $url -OutFile $dosya -UseBasicParsing
  return $dosya
}

function Node-Bul {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $cmd) { return $null }
  try {
    $v = (& node -v).Trim().TrimStart('v')
    if ([int]($v.Split('.')[0]) -ge 18) { return $v }
  } catch {}
  return $null
}

function Python-Bul {
  # Store yönlendiricisi (WindowsApps\python.exe) gerçek Python değildir; sürüm sorgusuyla eleriz.
  $adaylar = @()
  if (Get-Command py -ErrorAction SilentlyContinue) { $adaylar += ,@('py', '-3') }
  if (Get-Command python -ErrorAction SilentlyContinue) { $adaylar += ,@('python') }
  foreach ($k in @('Python313', 'Python312', 'Python311', 'Python310', 'Python39', 'Python38')) {
    $p = Join-Path $env:LOCALAPPDATA "Programs\Python\$k\python.exe"
    if (Test-Path $p) { $adaylar += ,@($p) }
  }
  foreach ($a in $adaylar) {
    try {
      $exe = $a[0]; $arg = @($a | Select-Object -Skip 1)
      $out = & $exe @arg -c "import sys; print(sys.version_info[0], sys.version_info[1]); print(sys.executable)" 2>$null
      if ($LASTEXITCODE -eq 0 -and $out -and $out.Count -ge 2) {
        $ver = $out[0].Split(' ')
        if ([int]$ver[0] -eq 3 -and [int]$ver[1] -ge 8 -and (Test-Path $out[1])) { return $out[1].Trim() }
      }
    } catch {}
  }
  return $null
}

function Kasa-Sec {
  Adim 'Not kasası aranıyor (Obsidian kasaları)...'
  $koklar = @()
  Get-ChildItem -LiteralPath $env:USERPROFILE -Directory -Force -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -ne 'AppData' -and -not $_.Name.StartsWith('.') } |
    ForEach-Object { $koklar += $_.FullName }
  Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue |
    Where-Object { $_.Free -ne $null -and $_.Root -ne "$env:SystemDrive\" } |
    ForEach-Object { $koklar += $_.Root }

  $bulunan = @{}
  foreach ($k in $koklar) {
    Get-ChildItem -LiteralPath $k -Directory -Recurse -Depth 4 -Force -Filter '.obsidian' -ErrorAction SilentlyContinue |
      ForEach-Object { $bulunan[$_.Parent.FullName] = $_.LastWriteTime }
  }
  $liste = @($bulunan.GetEnumerator() | Sort-Object Value -Descending | ForEach-Object { $_.Key })

  if ($liste.Count -eq 1) {
    Bilgi "Bulundu: $($liste[0])"
    $c = Read-Host '    Bu klasör kullanılsın mı? (Enter = evet, h = başka klasör seç)'
    if ($c -notmatch '^[hHnN]') { return $liste[0] }
  } elseif ($liste.Count -gt 1) {
    Bilgi 'Birden fazla kasa bulundu:'
    for ($i = 0; $i -lt $liste.Count; $i++) { Bilgi ("  [{0}] {1}" -f ($i + 1), $liste[$i]) }
    Bilgi '  [0] Başka bir klasör seç'
    $c = Read-Host '    Numara (Enter = 1)'
    if ([string]::IsNullOrWhiteSpace($c)) { return $liste[0] }
    $n = 0
    if ([int]::TryParse($c, [ref]$n) -and $n -ge 1 -and $n -le $liste.Count) { return $liste[$n - 1] }
  } else {
    Bilgi 'Obsidian kasası bulunamadı. Notlarının bulunduğu klasörü seç.'
  }

  Add-Type -AssemblyName System.Windows.Forms
  $d = New-Object System.Windows.Forms.FolderBrowserDialog
  $d.Description = 'Notlarının (.md dosyaları) bulunduğu klasörü seç'
  $d.ShowNewFolderButton = $false
  if ($d.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) { throw 'Klasör seçilmedi, kurulum durduruldu.' }
  return $d.SelectedPath
}

function Sablon-Ekle($vault, $ad) {
  # Başlangıç düzeni: klasör yapısı + örnek notlar. Zip'te Windows'un bozabileceği emoji/Türkçe
  # dosya adı olmasın diye kaynaklar ASCII adlı; hedef adları burada. Var olan dosyaya dokunmaz.
  $bugun = Get-Date
  $tarih = $bugun.ToString('yyyy-MM-dd')
  $harita = [ordered]@{
    'brifing.md'                             = '🔮 850-Companion\Brifing.md'
    'ben.md'                                 = '🔮 850-Companion\Ben.md'
    'knowledge\index.md'                     = 'knowledge\index.md'
    'knowledge\concepts\ikinci-beyin.md'     = 'knowledge\concepts\ikinci-beyin.md'
    'knowledge\concepts\atomik-not.md'       = 'knowledge\concepts\atomik-not.md'
    'knowledge\connections\fikirden-goreve.md' = 'knowledge\connections\fikirden-goreve.md'
    'tasks\ilk-gorev.md'                     = 'tasks\ilk-gorev.md'
    'projects\ilk-proje.md'                  = 'projects\ilk-proje.md'
    'daily\gunluk.md'                        = "daily\$tarih.md"
    'templates\kavram.md'                    = '📋 Templates\Kavram.md'
    'templates\gorev.md'                     = '📋 Templates\Görev.md'
    'templates\gunluk.md'                    = '📋 Templates\Günlük.md'
  }
  $utf8 = New-Object Text.UTF8Encoding $false
  $eklenen = 0
  $kayit = @()
  foreach ($k in $harita.Keys) {
    $kaynak = Join-Path $Hedef "sablon\$k"
    $hedefDosya = Join-Path $vault $harita[$k]
    if (-not (Test-Path -LiteralPath $kaynak) -or (Test-Path -LiteralPath $hedefDosya)) { continue }
    $metin = [IO.File]::ReadAllText($kaynak, $utf8)
    $metin = $metin.Replace('{{AD}}', $ad).Replace('{{TARIH}}', $tarih).Replace('{{SAAT}}', $bugun.ToString('HH:mm')).Replace('{{HAFTAYA}}', $bugun.AddDays(7).ToString('yyyy-MM-dd'))
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $hedefDosya) | Out-Null
    [IO.File]::WriteAllText($hedefDosya, $metin, $utf8)
    $eklenen++
    # Şablonlar (📋 Templates) kalıcıdır; yalnız örnek notlar temizlenebilir diye kaydedilir.
    if (-not $k.StartsWith('templates\')) {
      $kayit += [pscustomobject]@{ yol = $harita[$k]; sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $hedefDosya).Hash }
    }
  }
  if ($kayit.Count) {
    # ornekleri-temizle.ps1 bu listeyi okur; içeriği değişmemiş notları çöpe atar.
    $dosya = Join-Path (Split-Path -Parent $Ayarlar) 'ornek-notlar.json'
    $eski = @()
    if (Test-Path $dosya) { try { $eski = @(Get-Content -Raw -Encoding UTF8 $dosya | ConvertFrom-Json | ForEach-Object { $_ }) } catch {} }
    $yeni = @($eski | Where-Object { $_.yol -notin $kayit.yol }) + $kayit
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dosya) | Out-Null
    [IO.File]::WriteAllText($dosya, (ConvertTo-Json -InputObject @($yeni) -Depth 4), $utf8)
  }
  Bilgi "$eklenen başlangıç notu eklendi (var olanlara dokunulmadı)."
}

function Ayar-Yaz($vault, $python, $ad) {
  $dir = Split-Path -Parent $Ayarlar
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $obj = New-Object PSObject
  if (Test-Path $Ayarlar) {
    try { $obj = Get-Content -Raw -Encoding UTF8 $Ayarlar | ConvertFrom-Json } catch { $obj = New-Object PSObject }
  }
  $obj | Add-Member -NotePropertyName vaultPath -NotePropertyValue $vault -Force
  $obj | Add-Member -NotePropertyName pythonPath -NotePropertyValue $python -Force
  $obj | Add-Member -NotePropertyName userName -NotePropertyValue $ad -Force
  # BOM'suz UTF-8: uygulama JSON.parse ile okur, BOM'u kabul etmez.
  [IO.File]::WriteAllText($Ayarlar, ($obj | ConvertTo-Json -Depth 10), (New-Object Text.UTF8Encoding $false))
}

function Kisayol($klasor, $exe, $ad = $UygulamaAdi, $arg = "`"$Hedef`"") {
  $sh = New-Object -ComObject WScript.Shell
  $lnk = $sh.CreateShortcut((Join-Path $klasor "$ad.lnk"))
  $lnk.TargetPath = $exe
  $lnk.Arguments = $arg
  $lnk.WorkingDirectory = $Hedef
  $lnk.IconLocation = (Join-Path $Hedef 'assets\icon.ico')
  $lnk.Description = 'Notları 3B galaksi olarak gösterir'
  $lnk.Save()
}

try {
  Write-Host "$UygulamaAdi kurulumu başlıyor." -ForegroundColor Green

  # ---------------------------------------------------------------- 1. bağımlılıklar
  Adim 'Node.js denetleniyor...'
  if (-not (Node-Bul)) {
    if (Winget-Var) { Winget-Kur 'OpenJS.NodeJS.LTS' }
    if (-not (Node-Bul)) {
      $msi = Indir $NodeMsi
      Bilgi 'Node.js kuruluyor (yönetici izni istenebilir)...'
      $p = Start-Process msiexec.exe -ArgumentList "/i `"$msi`" /passive /norestart" -Wait -PassThru
      if ($p.ExitCode -ne 0 -and $p.ExitCode -ne 3010) { throw "Node.js kurulamadı (msiexec kodu $($p.ExitCode))." }
      Yolu-Tazele
    }
    if (-not (Node-Bul)) { throw 'Node.js kurulamadı. https://nodejs.org adresinden LTS sürümünü kurup betiği yeniden çalıştır.' }
  }
  Bilgi "Node.js $(Node-Bul)"

  Adim 'Python denetleniyor...'
  $python = Python-Bul
  if (-not $python) {
    if (Winget-Var) { Winget-Kur 'Python.Python.3.12' }
    $python = Python-Bul
    if (-not $python) {
      $exe = Indir $PythonExe
      Bilgi 'Python kuruluyor...'
      $p = Start-Process $exe -ArgumentList '/quiet InstallAllUsers=0 PrependPath=1 Include_launcher=1' -Wait -PassThru
      if ($p.ExitCode -ne 0) { throw "Python kurulamadı (kod $($p.ExitCode))." }
      Yolu-Tazele
      $python = Python-Bul
    }
    if (-not $python) { throw 'Python kurulamadı. https://www.python.org adresinden kurup betiği yeniden çalıştır.' }
  }
  Bilgi "Python: $python"

  # ---------------------------------------------------------------- 2. uygulama dosyaları
  Adim "Uygulama kopyalanıyor: $Hedef"
  if ((Resolve-Path $Kaynak).Path.TrimEnd('\') -ne $Hedef.TrimEnd('\')) {
    & robocopy $Kaynak $Hedef /E /NFL /NDL /NJH /NJS /NP /XD node_modules .git data test-kasa tanitim referans | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Dosyalar kopyalanamadı (robocopy kodu $LASTEXITCODE)." }
  }

  Adim 'Bağımlılıklar kuruluyor (ilk seferde birkaç dakika sürebilir)...'
  Push-Location $Hedef
  try {
    if (Test-Path 'package-lock.json') { & npm.cmd ci --no-audit --no-fund } else { & npm.cmd install --no-audit --no-fund }
    if ($LASTEXITCODE -ne 0) { throw "npm kurulumu başarısız (kod $LASTEXITCODE). İnternet bağlantısını denetleyip yeniden dene." }
  } finally { Pop-Location }
  $electron = Join-Path $Hedef 'node_modules\electron\dist\electron.exe'
  if (-not (Test-Path $electron)) { throw "Electron bulunamadı: $electron" }

  # ---------------------------------------------------------------- 3-5. kasa, şablon ve ayarlar
  $vault = Kasa-Sec
  Bilgi "Kasa: $vault"

  Adim 'Kişiselleştirme'
  $ad = (Read-Host '    Adın ne? (karşılama ekranında görünür)').Trim()
  if (-not $ad) { $ad = $env:USERNAME }
  $mdSayisi = @(Get-ChildItem -LiteralPath $vault -Recurse -File -Filter '*.md' -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notmatch '\\\.' }).Count
  Bilgi "Kasada $mdSayisi not var."
  Bilgi 'Başlangıç düzeni: Kernel, Kavramlar, Bağlantılar, Görevler, Projeler, Günlük klasörleri ve örnek notlar.'
  $c = Read-Host '    Kasaya eklensin mi? (Enter = evet, h = hayır)'
  if ($c -notmatch '^[hHnN]') { Sablon-Ekle $vault $ad }

  Ayar-Yaz $vault $python $ad
  Bilgi "Ayarlar: $Ayarlar"

  # ---------------------------------------------------------------- 6. kısayollar ve açılış
  Adim 'Kısayollar oluşturuluyor...'
  Kisayol ([Environment]::GetFolderPath('Desktop')) $electron
  Kisayol ([Environment]::GetFolderPath('Programs')) $electron
  $temizle = Join-Path $Hedef 'windows\ornekleri-temizle.ps1'
  Kisayol ([Environment]::GetFolderPath('Programs')) "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" "$UygulamaAdi - Örnek notları temizle" "-NoProfile -STA -ExecutionPolicy Bypass -File `"$temizle`""

  Adim 'Uygulama açılıyor...'
  Start-Process -FilePath $electron -ArgumentList "`"$Hedef`"" -WorkingDirectory $Hedef
  Write-Host ''
  Write-Host "Kurulum tamamlandı. Sonraki açılışlar için masaüstündeki '$UygulamaAdi' kısayolunu kullan." -ForegroundColor Green
  Start-Sleep -Seconds 4
  exit 0
} catch {
  Write-Host ''
  Write-Host "HATA: $($_.Exception.Message)" -ForegroundColor Red
  Read-Host 'Kapatmak için Enter'
  exit 1
}
