#!/bin/bash
# Builds "Tasks Things View Helper.app" (universal: Apple silicon + Intel) and
# a zip of it, on macOS with Xcode or the Command Line Tools.
#
#   helper/build.sh [version]
#
# Signing: set SIGN_IDENTITY to a certificate's SHA-1 (and optionally
# SIGN_KEYCHAIN). Releases are signed with the project's self-signed
# certificate, whose fingerprint the plugin checks before installing
# (HELPER_CERT_SHA1 in src/remindersClient.ts). Without SIGN_IDENTITY the app
# is ad-hoc signed, which is fine for local testing but macOS then asks for
# Reminders access again after every rebuild.
set -euo pipefail

cd "$(dirname "$0")"
VERSION="${1:-$(node -p "require('../manifest.json').version" 2>/dev/null || echo dev)}"
OUT="build"
APP="$OUT/Tasks Things View Helper.app"
EXE="TasksThingsViewHelper"

rm -rf "$OUT"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$OUT/obj"

for arch in arm64 x86_64; do
    swiftc -O -swift-version 5 -target "$arch-apple-macos14.0" \
        -o "$OUT/obj/$EXE-$arch" Sources/*.swift
done
lipo -create -output "$APP/Contents/MacOS/$EXE" "$OUT/obj/$EXE-arm64" "$OUT/obj/$EXE-x86_64"

sed "s/__VERSION__/$VERSION/g" Info.plist > "$APP/Contents/Info.plist"
plutil -lint "$APP/Contents/Info.plist" >/dev/null

"$APP/Contents/MacOS/$EXE" --render-icon "$OUT/AppIcon.iconset"
iconutil -c icns -o "$APP/Contents/Resources/AppIcon.icns" "$OUT/AppIcon.iconset"

if [ -n "${SIGN_IDENTITY:-}" ]; then
    codesign --force --timestamp=none \
        ${SIGN_KEYCHAIN:+--keychain "$SIGN_KEYCHAIN"} \
        --sign "$SIGN_IDENTITY" "$APP"
else
    codesign --force --sign - "$APP"
fi
codesign --verify --strict "$APP"

# ditto keeps the bundle's structure and signature intact.
ditto -c -k --keepParent "$APP" "$OUT/TasksThingsViewHelper.zip"
echo "Built $APP ($VERSION) and $OUT/TasksThingsViewHelper.zip"
