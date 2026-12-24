# Shared updater

The **Version** row with the **Update** button at the bottom of a plugin's settings, the code that installs a plugin, and the script that makes a release. Used by every plugin in this repo.

Each plugin has its own copy in `source/updater/`, so its source zip is complete. **Change the files here, then run `node shared/updater/sync.js`**; `--check` tells you whether a copy differs.

| File | What it does |
|---|---|
| `update.js` | In the plugin: reads `latest.json` on `main` (20 seconds after the start, then daily). When the button is pressed, it reads that file again, so you always get the newest version, downloads the zip and checks its sha256. |
| `web.js` | Downloads over HTTPS without the four helper threads that Node's `fetch` and address lookup start. Plugins use its `lookup` for their own connections. |
| `Update.cs` | `update.exe`, built with the C# compiler that is part of Windows. Runs from a temporary folder, so it outlives the plugin. Unpacks the zip and checks that it is this plugin and version. Then closes the Ajazz software, installs the new version and opens the software again. |
| `PluginFolder.cs` | Installs and removes a plugin: copies the new version next to the old one, carries the saved files over and swaps the folders, so a failure leaves the old version working. The [store](../../store) is built with the same file. |
| `update-row.js` | The Version row in the settings panel. |
| `old/` | The PowerShell installer. Only for versions from before `update.exe`: see `old` below. |
| `release.js` | `npm run release`: both zips and `latest.json`. Also the options every plugin is bundled with (`BUNDLE`) and `compile()` for small C# programs. |
| `update-test.js` | Tests all of it for one plugin, with the built plugin and a pretend plugins folder. Needs Windows. |

## plugin.json

- `id`, `folder`, `name`, `repoFolder`: the plugin, its `.sdPlugin` folder, its name in the panel, and its folder in this repo.
- `versionFile`: the file in the plugin folder that has `Version`. `needs`: files a complete download must have.
- `keep`: what the plugin saves in its own folder. An update carries these over, and a release never contains them. **Forgetting one here loses it at the next update.**
- `result`: where `update.exe` leaves the outcome for the plugin to show.
- `release`: where the build puts the plugin (`built`), the folders of its code and settings panel, and what the test needs to run the plugin without real devices.
- `patch` (Soundpad): this release adds files and lines of text to a plugin from the Ajazz store. `plugin` is what messages call that plugin, `own` is everything the patch has in its folder, and `changes` are the lines: `file`, the text they go `after` or `before`, the lines to `add`, and a text that means "this is another version, leave it alone" (`not`). Removing takes exactly those lines out again.
- `release.old`: for versions from before `update.exe`, which install with PowerShell scripts and look for files the plugin no longer has. `files` are put in the zip as empty scripts, `folder` is the folder their zip had everything in, and `installer` and `scripts` are for the names their scripts had. **It can go when nobody has those versions any more**, together with the folder `old/`: Bambu Monitor before 2.3.0, iCUE Battery 1.2.0, Mouse Info 1.5.0, Moza 0.7.0, Now Playing 2.3.0, Smart Home 2.2.0, Soundpad patch 1.2.0, System Vitals 1.4.0, TrueNAS 1.5.0. Such a copy then has to be updated with the store once.

## Adding it to a plugin

1. Write `source/updater/plugin.json` (copy one from another plugin) and run `sync.js`.
2. Build script: `require('../updater/release').addUpdater(<built plugin folder>)`.
3. Plugin: make an `Updater`, send `updater.view()` as `update` in the panel state, send the state again on its `change` event, pass the panel's message type to `updater.onPanel(type)`, and call `updater.start()`.
4. Settings panel: `<div id="updateRow"></div>`, `<script src="update-row.js">`, `UpdateRow(...)` and `row.show(state.update)`.
5. `package.json`: `"release": "<build> && node updater/release.js"`, and `node updater/update-test.js` in `test`.
