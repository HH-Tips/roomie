#!/usr/bin/env bash
set -euo pipefail

BIN_DIR="${XDG_BIN_HOME:-$HOME/.local/bin}"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}"

rm -f "$BIN_DIR/roomie"
rm -f "$DATA_DIR/applications/roomie.desktop"

for size in 32x32 128x128 256x256 512x512; do
  rm -f "$DATA_DIR/icons/hicolor/$size/apps/roomie.png"
done

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$DATA_DIR/applications" 2>/dev/null || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t "$DATA_DIR/icons/hicolor" 2>/dev/null || true
fi

echo "roomie uninstalled."
echo "Note: user configuration and data (~/.config/roomie, ~/.local/share/roomie) were preserved."
