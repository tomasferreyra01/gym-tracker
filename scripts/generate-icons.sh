#!/bin/sh
# Renders public/icon.svg to the PNG icons the PWA needs (macOS `sips`, no extra dependencies).
# The glyph sits inside the maskable safe zone, so one artwork serves both purposes.
set -e
cd "$(dirname "$0")/../public"
sips -s format png -z 192 192 icon.svg --out pwa-192x192.png >/dev/null
sips -s format png -z 512 512 icon.svg --out pwa-512x512.png >/dev/null
sips -s format png -z 512 512 icon.svg --out pwa-maskable-512x512.png >/dev/null
sips -s format png -z 180 180 icon.svg --out apple-touch-icon.png >/dev/null
