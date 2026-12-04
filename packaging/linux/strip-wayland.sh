#!/usr/bin/env bash
# AppImage'a derleme makinesinden (Ubuntu 22.04) kopyalanan libwayland kütüphanelerini çıkarır.
# Arch/CachyOS gibi güncel dağıtımlarda sistemin libwayland-client/Mesa sürümüyle çakışıyorlar;
# çıkarılınca sistemdekiler kullanılır. Kullanım: strip-wayland.sh <dosya.AppImage>
set -euo pipefail
APPIMAGE="$(realpath "$1")"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
chmod +x "$APPIMAGE"
OFFSET="$("$APPIMAGE" --appimage-offset)"
(cd "$WORK" && "$APPIMAGE" --appimage-extract >/dev/null)
rm -fv "$WORK"/squashfs-root/usr/lib/libwayland-*.so*
head -c "$OFFSET" "$APPIMAGE" > "$WORK/out.AppImage"
mksquashfs "$WORK/squashfs-root" "$WORK/fs.squashfs" -comp zstd -root-owned -noappend -quiet >/dev/null
cat "$WORK/fs.squashfs" >> "$WORK/out.AppImage"
chmod +x "$WORK/out.AppImage"
cp "$WORK/out.AppImage" "$APPIMAGE"
