#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ ! -f "$SCRIPT_DIR/bin/roomie" ]]; then
  echo "Error: '$SCRIPT_DIR/bin/roomie' not found." >&2
  exit 1
fi

BIN_DIR="${XDG_BIN_HOME:-$HOME/.local/bin}"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}"

install -Dm755 "$SCRIPT_DIR/bin/roomie" "$BIN_DIR/roomie"

for size in 32x32 128x128 256x256 512x512; do
  icon_src="$SCRIPT_DIR/share/icons/hicolor/$size/apps/roomie.png"
  if [[ -f "$icon_src" ]]; then
    install -Dm644 "$icon_src" "$DATA_DIR/icons/hicolor/$size/apps/roomie.png"
  fi
done

BIN_PATH="$BIN_DIR/roomie"
ESCAPED_BIN="${BIN_PATH//%/%%}"
if [[ "$ESCAPED_BIN" == *[[:space:]]* || "$ESCAPED_BIN" == *\"* || "$ESCAPED_BIN" == *\\* ]]; then
  ESCAPED_BIN="${ESCAPED_BIN//\\/\\\\}"
  ESCAPED_BIN="${ESCAPED_BIN//\"/\\\"}"
  EXEC_LINE="\"$ESCAPED_BIN\""
else
  EXEC_LINE="$ESCAPED_BIN"
fi

TEMPLATE="$(cat "$SCRIPT_DIR/share/applications/roomie.desktop")"
RENDERED="${TEMPLATE//__EXEC__/$EXEC_LINE}"

mkdir -p "$DATA_DIR/applications"
printf '%s\n' "$RENDERED" > "$DATA_DIR/applications/roomie.desktop"
chmod 644 "$DATA_DIR/applications/roomie.desktop"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$DATA_DIR/applications" 2>/dev/null || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t "$DATA_DIR/icons/hicolor" 2>/dev/null || true
fi

MISSING_LIBS="$(ldd "$BIN_DIR/roomie" 2>/dev/null | grep "not found" || true)"
if [[ -n "$MISSING_LIBS" ]]; then
  echo "Warning: missing shared libraries detected:" >&2
  echo "$MISSING_LIBS" >&2
  echo >&2
  echo "Install system runtime dependencies:" >&2
  echo "  Debian/Ubuntu: sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0" >&2
  echo "  Fedora:        sudo dnf install webkit2gtk4.1 gtk3" >&2
  echo "  openSUSE:      sudo zypper install libwebkit2gtk-4_1-0 gtk3" >&2
  echo "  Arch/CachyOS:  sudo pacman -S webkit2gtk-4.1 gtk3" >&2
fi

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    echo "Warning: '$BIN_DIR' is not in your PATH." >&2
    echo "Add it to your shell profile, e.g.:" >&2
    echo "  export PATH=\"$BIN_DIR:\$PATH\"" >&2
    ;;
esac

echo "roomie installed to $BIN_DIR/roomie"
