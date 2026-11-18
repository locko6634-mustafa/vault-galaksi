#!/usr/bin/env bash
# İkinci Beyin - 3B harita masaüstü uygulamasını başlatır.
# Her dizinden çalışır; argüman ve ortam değişkenlerinden bağımsızdır.
set -euo pipefail
DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
cd "$DIR"
# Doğrudan Electron ikilisi (node sarmalayıcısına ve PATH'teki node'a bağımlı olmaz);
# yoksa npm'in node_modules/.bin/electron sarmalayıcısına düşer.
ELECTRON="$DIR/node_modules/electron/dist/electron"
[[ -x "$ELECTRON" ]] || ELECTRON="$DIR/node_modules/.bin/electron"
if [[ ! -x "$ELECTRON" ]]; then
  echo "Electron bulunamadı: $ELECTRON" >&2
  exit 1
fi
unset ELECTRON_RUN_AS_NODE
# Wayland (Hyprland) için yerel ozone; X11 oturumunda otomatik X11'e düşer.
exec "$ELECTRON" "$DIR" --ozone-platform-hint=auto --class=ikinci-beyin
