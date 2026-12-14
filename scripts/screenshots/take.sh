#!/bin/bash
# Takes the README / website screenshots from a demo vault of made-up tasks, so no real data
# shows. Linux, needs Xvfb (xvfb-run) and an extracted Obsidian AppImage.
#   OBSIDIAN=~/squashfs-root/obsidian STYLE_VAULT=~/Documents/PersonalVault scripts/screenshots/take.sh
# STYLE_VAULT is only read for its theme (Primary-new), two CSS snippets and appearance.json.
# Fonts come from the system: the interface font is Maple Mono NF CN.
# Writes PNG and WebP files to docs/screenshots/ (copy the WebP ones to the website).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../.." && pwd)"
work="$here/work"; port=9333
OBSIDIAN="${OBSIDIAN:-$HOME/squashfs-root/obsidian}"; STYLE_VAULT="${STYLE_VAULT:-$HOME/Documents/PersonalVault}"
(cd "$repo" && npm run build >/dev/null && npm run install-plugin >/dev/null)
mkdir -p "$work/userdata" "$here/out"
node "$here/make-vault.mjs" "$work/Demo vault" "$repo" "$STYLE_VAULT"
printf '{"vaults":{"demo0000000000ab":{"path":"%s","ts":1,"open":true}},"updateDisabled":true}\n' "$work/Demo vault" > "$work/userdata/obsidian.json"
xvfb-run -a -s "-screen 0 1600x2400x24" "$OBSIDIAN" --user-data-dir="$work/userdata" \
  --remote-debugging-port=$port --no-sandbox --disable-gpu >"$work/obsidian.log" 2>&1 &
trap 'node "$here/cdp.mjs" eval "require(\"electron\").remote.app.quit()" >/dev/null 2>&1 || true' EXIT
for _ in $(seq 30); do curl -s localhost:$port/json >/dev/null && break; sleep 1; done; sleep 3
node "$here/cdp.mjs" eval "$(cat "$here/setup.js")" >/dev/null
node "$here/cdp.mjs" eval "$(cat "$here/setup.js")" >/dev/null   # again, after plugins load
"$here/shoot.sh" dark >/dev/null; "$here/shoot.sh" light >/dev/null
mkdir -p "$repo/docs/screenshots"; mv "$here"/out/* "$repo/docs/screenshots/"
echo "Screenshots in docs/screenshots/ (the WebP copies are for the website: projects/attachments/tasks-things-view/)"
