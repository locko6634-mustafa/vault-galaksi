#!/usr/bin/env bash
# İkinci Beyin uygulamasını masaüstü menüsüne kurar (~/.local/share/applications).
set -euo pipefail
DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
DESKTOP="$APPS/ikinci-beyin.desktop"

chmod +x "$DIR/galaksi.sh"
mkdir -p "$APPS"
cat > "$DESKTOP" <<DESK
[Desktop Entry]
Type=Application
Version=1.5
Name=İkinci Beyin
GenericName=3B Not Haritası
Comment=Vault notlarını kara delik merkezli 3B galaksi olarak gösterir
Exec="$DIR/galaksi.sh"
Path=$DIR
Icon=$DIR/assets/icon.png
Terminal=false
Categories=Utility;
Keywords=obsidian;vault;galaksi;beyin;not;
StartupNotify=true
StartupWMClass=ikinci-beyin
DESK
chmod 644 "$DESKTOP"

if command -v desktop-file-validate >/dev/null 2>&1; then
  desktop-file-validate "$DESKTOP"
fi
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS" || true
fi
echo "Kuruldu: $DESKTOP"
