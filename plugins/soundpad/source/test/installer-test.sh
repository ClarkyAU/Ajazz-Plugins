#!/bin/sh
# Runs the real install.ps1 / uninstall.ps1 against a copy of the store plugin's manifest and a
# made-up settings panel. PWSH = the PowerShell to use. Run tools/build.js first.
set -e
cd "$(dirname "$0")/.."
[ -n "$PWSH" ] || PWSH=$(command -v powershell.exe || command -v pwsh)
OUT=test/out/installer; rm -rf $OUT; mkdir -p $OUT/rel $OUT/plugins
node -e "require('./updater/release').stage('$OUT/rel')"
P=$OUT/plugins/com.hotspot.soundpad.sdPlugin
cp -r test/fixtures/store-plugin $P
PANEL=PropertyInspector/Play/index.html
ORIG=$(sha1sum < $P/manifest.json)
fail() { echo "FAIL: $1"; exit 1; }
run() { "$PWSH" -NoProfile -ExecutionPolicy Bypass -File $OUT/rel/$1 -PluginsDir $OUT/plugins -NoRestart; }
run install.ps1 >/dev/null || fail "install exit code"
grep -q '"CodePathWin": "patch/index.js"' $P/manifest.json || fail "manifest not patched"
node -e "JSON.parse(require('fs').readFileSync('$P/manifest.json','utf8'))" || fail "manifest not valid JSON"
[ "$(sha1sum < $P/manifest.json)" = "$(sha1sum < test/fixtures/manifest.patched-hw.json)" ] || fail "patched manifest differs from the one confirmed on the PC"
cmp -s $P/patch/index.js dist/com.hotspot.soundpad.sdPlugin/patch/index.js || fail "helper not copied"
[ "$(sha1sum < $P/manifest.original.json)" = "$ORIG" ] || fail "backup differs"
[ "$(grep -c 'patch/panel.js' $P/$PANEL)" = 1 ] || fail "Version row not added to the settings panel"
echo "ok install"
run install.ps1 >/dev/null || fail "second install"
[ "$(grep -c CodePathWin $P/manifest.json)" = 1 ] || fail "second install patched twice"
[ "$(sha1sum < $P/manifest.original.json)" = "$ORIG" ] || fail "second install overwrote the backup"
[ "$(grep -c 'patch/panel.js' $P/$PANEL)" = 1 ] || fail "second install added the Version row twice"
echo "ok install twice"
run uninstall.ps1 >/dev/null || fail "uninstall exit code"
[ "$(sha1sum < $P/manifest.json)" = "$ORIG" ] || fail "uninstall did not restore the manifest"
[ ! -e $P/patch ] && [ ! -e $P/manifest.original.json ] || fail "uninstall left patch files"
cmp -s $P/$PANEL test/fixtures/store-plugin/$PANEL || fail "uninstall did not restore the settings panel"
echo "ok uninstall"
sed 's/"CodePath": "SoundpadPlugin.exe",/"CodePath": "SoundpadPlugin2.exe",/' test/fixtures/store-plugin/manifest.json > $P/manifest.json
B=$(sha1sum < $P/manifest.json)
if run install.ps1 >/dev/null; then fail "installed on an unknown plugin version"; fi
[ "$(sha1sum < $P/manifest.json)" = "$B" ] && [ ! -e $P/patch ] || fail "changed files on an unknown version"
echo "ok refuses an unknown version"
rm -rf $OUT/plugins/com.hotspot.soundpad.sdPlugin
if run install.ps1 >/dev/null; then fail "installed without the store plugin"; fi
echo "ok refuses without the store plugin"
echo "installer tests passed"
