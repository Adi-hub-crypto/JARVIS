#!/bin/sh
# Linux and macOS: sh start.sh
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null || { echo "JARVIS needs Node.js 20 or newer: https://nodejs.org"; exit 1; }
exec node server.js "$@"
