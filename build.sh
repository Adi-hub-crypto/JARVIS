#!/bin/zsh
# Builds "JARVIS Helper.app", the small app that holds the macOS permissions (Calendar, Reminders, Notes, Messages).
# Needs the Xcode command line tools: xcode-select --install
set -e
cd "$(dirname "$0")"
command -v swiftc >/dev/null || { echo "Install the Xcode command line tools first:  xcode-select --install"; exit 1; }
APP="JARVIS Helper.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
cp Info.plist "$APP/Contents/Info.plist"
swiftc -O helper.swift -o "$APP/Contents/MacOS/jarvis-mac"
# Signed for this Mac only. Rebuilding changes the signature, so macOS asks for its permissions again.
codesign --force --sign - "$APP"
echo "Built mac/$APP. Turn on the parts you want in JARVIS › Settings › This Mac."
