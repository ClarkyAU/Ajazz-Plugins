# Soundpad "right sound" patch - source

Fixes the Ajazz store plugin `com.hotspot.soundpad` (Soundpad Integration 1.0.260929) playing the
wrong sound after the Soundpad list changes. The store plugin plays by Soundpad position number;
this helper sits between the Stream Dock software and `SoundpadPlugin.exe`, and before each Play
Sound press it asks the exe for the current list (its own "refresh" command), finds the sound by
name and corrects the number.

- `src/index.js` - the helper. `src/main.js` starts it. `src/panel.js` adds the Version row to the settings panels.
- `npm run build` - bundles the helper (with `ws`) and collects the patch's files in `dist/` (esbuild, Node 20).
- `npm run release` - builds, then makes both zips in `../releases` and `../latest.json` (merging it publishes the update).
- `updater/` - the Update button and release script, shared with other plugins: see `shared/updater/README.md` in the repo.
- `installer/` - install.bat / install.ps1 (patches the installed store plugin, keeps a copy of its
  manifest), uninstall.bat / uninstall.ps1 (puts it back), README.txt for the release zip.
- `plugin-files/` - small files copied into the plugin folder next to the helper.
- `npm test` - builds, then runs everything (after `npm ci`; set NODE20 to a Node 20):
  - `test/patch.test.js` - 14 tests against `test/tools/host.js` (fake Stream Dock host) and
    `test/tools/fake-exe.js` (fake SoundpadPlugin.exe, behaving the way its log shows).
  - `test/installer-test.sh` - runs the real install.ps1 / uninstall.ps1.
  - `updater/update-test.js` - the Update button (needs Windows).
  - `test/sample-list.json`, `test/sample-settings.txt` - a sound list and key settings with the same
    shape as the store plugin's log (positions, duplicates, stale categories), with made-up names.
  - `test/fixtures/` - the store plugin's manifest with a made-up settings panel, and the patched manifest confirmed on the PC.

The manifest change the installer makes, after `"CodePath": "SoundpadPlugin.exe",`:
`"CodePathWin": "patch/index.js", "Nodejs": { "Version": "20" },`
