#!/usr/bin/env bash
# AppImage'ı sanal ekranda açar; 20 saniye ayakta kalıyorsa başarılı sayar.
set -uo pipefail
APPIMAGE="$(realpath "$1")"
chmod +x "$APPIMAGE"
APPIMAGE_EXTRACT_AND_RUN=1 xvfb-run -a timeout 20 "$APPIMAGE"
rc=$?
[ "$rc" -eq 124 ] || { echo "AppImage erken kapandı (çıkış kodu $rc)"; exit 1; }
echo "AppImage açıldı."
