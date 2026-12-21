#!/usr/bin/env bash
# Prepare node_modules. Offline (declared local toolchain): link /opt/web-game/js/node_modules.
# With network access `npm ci` works too (package-lock.json is the declared toolchain lock).
set -e
cd "$(dirname "$0")/.."
if [ -e node_modules ]; then echo "node_modules already present"; exit 0; fi
if [ -d /opt/web-game/js/node_modules ]; then
  ln -s /opt/web-game/js/node_modules node_modules
  echo "linked node_modules -> /opt/web-game/js/node_modules"
else
  npm ci
fi
