# Ikinci Beyin - 3B harita masaustu uygulamasini gelistirici olarak baslatir.
# Her dizinden calisir. GALAKSI_VAULT / GALAKSI_USERDATA disaridan verilirse aynen gecer.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

# ELECTRON_RUN_AS_NODE ayarliysa Electron uygulama yerine duz Node gibi calisir.
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

$electron = Join-Path $PSScriptRoot 'node_modules\electron\dist\electron.exe'
if (Test-Path -LiteralPath $electron) {
    & $electron $PSScriptRoot @args
    exit $LASTEXITCODE
}

$npm = Get-Command npm -ErrorAction SilentlyContinue
if (-not $npm) {
    Write-Host "Electron bulunamadi: $electron (ve npm PATH icinde degil). Once 'npm install' calistirin." -ForegroundColor Red
    exit 1
}
& npm start -- @args
exit $LASTEXITCODE
