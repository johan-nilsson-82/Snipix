#!/usr/bin/env bash
# What Tauri and the screen capture need to build on Ubuntu 24.04.
set -euo pipefail
sudo apt-get update
sudo apt-get install -y libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev \
  libxdo-dev libpipewire-0.3-dev libxcb1-dev libxrandr-dev libdbus-1-dev libwayland-dev \
  libegl-dev libgbm-dev clang patchelf xdg-utils
