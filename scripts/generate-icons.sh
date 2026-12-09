#!/bin/sh
# Renders assets/icon-source.png (1024x1024, black background, glyph centred) to the icons the
# PWA needs (macOS `sips`, no extra dependencies).
# The maskable icon shrinks the artwork and pads it with black so the glyph stays inside the
# safe zone (a circle of 80% of the size) once Android crops it.
set -e
cd "$(dirname "$0")/.."
src=assets/icon-source.png
out=public
sips -s format png -z 180 180 "$src" --out "$out/apple-touch-icon.png" >/dev/null
sips -s format png -z 192 192 "$src" --out "$out/pwa-192x192.png" >/dev/null
sips -s format png -z 512 512 "$src" --out "$out/pwa-512x512.png" >/dev/null
sips -s format png -z 64 64 "$src" --out "$out/favicon.png" >/dev/null
sips -s format png -z 440 440 "$src" --out "$out/pwa-maskable-512x512.png" >/dev/null
sips --padToHeightWidth 512 512 --padColor 000000 "$out/pwa-maskable-512x512.png" >/dev/null
