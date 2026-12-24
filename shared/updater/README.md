# Shared updater

The **Version** row with the **Update** button at the bottom of a plugin's settings, the installer, and the script that makes a release. Used by every plugin that has `source/updater/plugin.json`. Media (Now Playing) and TrueNAS had the button first and still have their own copy of the idea in `source/src/`.

Each plugin has its own copy in `source/updater/`, so its source zip is complete. **Change the files here, then run `node shared/updater/sync.js`**; `--check` tells you whether a copy differs.

| File | What it does |
|---|---|
| `update.js` | In the plugin: reads `latest.json` on `main` (20 seconds after the start, then daily), downloads the zip when the button is pressed, and checks its sha256, plugin and version. |
| `update.ps1` | Runs from a temporary folder in its own hidden window, so it outlives the plugin. Backs up the plugin, runs the new version's `install.ps1`, and puts the old version back if that fails. |
| `update-row.js` | The Version row in the settings panel. |
| `install.ps1`, `install.bat`, `uninstall.bat` | The installer. Copies the new version next to the old one, carries the saved files over, and swaps the folders. Smart Home and Soundpad have their own in `source/installer/`. |
| `release.js` | `npm run release`: both zips and `latest.json`. |
| `update-test.js` | Tests all of it for one plugin, with the built plugin and a pretend plugins folder. Needs Windows. |

## plugin.json

- `id`, `folder`, `name`, `repoFolder`: the plugin, its `.sdPlugin` folder, its name in the panel, and its folder in this repo.
- `versionFile`: the file in the plugin folder that has `Version`. `needs`: files a complete download must have.
- `keep`: what the plugin saves in its own folder. The installer carries these over, and a release never contains them. **Forgetting one here loses it at the next update.**
- `result`: where `update.ps1` leaves the outcome for the plugin to show.
- `release`: where the build puts the plugin (`built`), the folders of its code and settings panel, extra files for the zip, an own installer folder, and what the test needs to run the plugin without real devices.

## Adding it to a plugin

1. Write `source/updater/plugin.json` (copy one from another plugin) and run `sync.js`.
2. Build script: `require('../updater/release').addUpdater(<built plugin folder>)`.
3. Plugin: make an `Updater`, send `updater.view()` as `update` in the panel state, send the state again on its `change` event, pass the panel's message type to `updater.onPanel(type)`, and call `updater.start()`.
4. Settings panel: `<div id="updateRow"></div>`, `<script src="update-row.js">`, `UpdateRow(...)` and `row.show(state.update)`.
5. `package.json`: `"release": "<build> && node updater/release.js"`, and `node updater/update-test.js` in `test`.
