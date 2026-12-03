#!/bin/sh
# macOS: double-click to start JARVIS. Close this window to stop it.
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null || { echo "JARVIS needs Node.js 20 or newer. Get it from https://nodejs.org and open this again."; read -r _; exit 1; }
exec node server.js
