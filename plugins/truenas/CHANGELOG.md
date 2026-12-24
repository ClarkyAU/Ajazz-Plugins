# Changelog

Newest first.

## 1.5.1 - 2026-12-25

- The Update button looks for the newest version at the moment you press it. It used to install the one found by the last daily check, which could be an older one.

## 1.5.0 - 2026-12-24

- Installs and updates without PowerShell, with the same small program (`update.exe`) as the author's other plugins.
- If an update fails while the plugin keeps running, the settings panel gives the reason instead of "the installer did not start".
- Removed: the installer and its scripts. The Ajazz Plugin Store and the Update button install the plugin.

## 1.4.0 - 2026-12-24

- Lighter: sends 80% less picture data to the deck software and asks the NAS far less often. Looks the same.
- Joined keys: each key is sent only its own part of the shared picture, and only when that part changed.
- Pools, alerts and apps are only fetched while a key shows them, and at once when such a key appears. Pools and alerts refresh every 30 seconds (were 15 and 10), apps still every 5, live stats still every 2.
- When the NAS is off, the keys show the reason once and the log gets one line, instead of both changing on every retry. The same for a request that keeps failing.
- The link to the NAS is no longer compressed (not worth the work on a home network).
- Installer: closes only the Ajazz software and what runs from its folders. Before, it also closed any program in a folder with "Stream Dock" in its name.
- Settings panel: a half-typed address or API key is no longer tried after a short pause. It is saved on leaving the field, on Enter, on closing the panel, or after 5 seconds without typing.
- Unused code removed, and the plugin file is less than half the size.
- Tests: 57, plus 15 update checks.

## 1.3.0 - 2026-12-24

- Update button: the settings panel shows when a newer version is on GitHub and installs it with one click.
- Works the same as in the Media plugin. The plugin checks `latest.json` in this repo 20 seconds after it starts and then once a day. Nothing is downloaded or installed until the button is pressed.
- A download is checked (sha256, right plugin, right version) before anything changes, and the old version is put back if the installer fails.
- Installer: swaps the new version in whole, so a failed install leaves the old version working. The log and icon cache are kept.
- `npm run package` writes the release zips and `latest.json`.
- Tests: 51, plus 15 update checks in `test/update-test.js`.

## 1.2.1 - 2026-12-22

- Fixed: an Automatic app key could stop the wrong app if the app list re-sorted between the two presses. "Stop?" now belongs to the app, not the key. Automatic keys keep their app while one is starting or stopping, and sort again about 10 seconds later.
- Fixed: a NAS that didn't answer the login (for example while starting up) was reported as "API key rejected" and never retried. It now says "TrueNAS not ready" and keeps trying.
- Fixed: if the NAS stopped answering, old numbers stayed on the keys as if they were live. After about 30 seconds the plugin now reconnects, or asks for the live stats again.
- Apps that fail to start or stop now show "Failed".
- Storage shows usable space instead of raw disk space, which counts RAIDZ parity.
- "All ports" adds up the physical ports only, so bridge and VLAN traffic isn't counted twice.
- Alert texts no longer show codes such as `&quot;`.
- Settings panel: pasted text is saved at once, and closing the panel saves what was typed.
- New optional **Username** on the Setup key. With it the plugin uses `auth.login_ex`; the old login is removed in TrueNAS 28.
- "Allow self-signed certificate" is now off for new setups, with a hint when it's needed. Existing setups keep working as they are.
- Tests: 50. The 15 new ones are in `test/regression-tests.js`.

## 1.2.0 - 2026-10-18

- Renamed the plugin ID from `com.homelab.truenas` to `com.clarkyau.truenas`, to match the author's other plugins. Author is now clarkyau.
- Moving from the old name keeps everything:
  - The keys on the deck were switched to the new ID, keeping their per-key settings. The page file was backed up first.
  - The address and API key were handed over by a one-off helper in the old plugin folder. The new plugin imports them on first start and deletes the handover file straight away.
  - Confirmed on the author's deck: settings imported, connected, and all 14 keys came across.
- The installer now removes the old `com.homelab.truenas.sdPlugin` folder on install and on uninstall.
- Tests: 35, including a handover test with two fake hosts running side by side.

## 1.1.0 - 2026-10-17

- Fixed: System and Storage keys were blank on the real deck. A "%" sign in the key picture breaks it in the Ajazz software, so the percent sign is now drawn as shapes.
- Much bigger text, so it reads on the real keys: numbers about 52 px, labels 22 px, nothing under 19 px. Version 1.0 used 13-17 px, which was too small.
- New **Setup** key. It is the only place for the address and API key. It shows the connection status, NAS name and version, and pressing it opens the TrueNAS web page.
- Each key's settings panel now only shows its own options. Temperature units moved to System keys and speed units to Network keys, both saved per key.
- Every key has a **Shows** setting. Automatic picks from the key's position, and you can choose what any key shows, even inside a joined group.
- The default for a row of Network keys is now Download, Upload, then a graph. The port name only shows if you choose it.
- Neighbouring Graph keys share one graph. Graphs allow for the gap between keys, so lines meet up.
- Network and Storage keys now join even when they show different ports or pools.
- Small fixes: shorter labels that fit ("Set up here", "1 problem", "Stop?").

## 1.0.0 - 2026-10-17

First version.
- Keys: System (CPU, memory, temperature, ZFS cache, uptime, graph), Network (down/up speed, port, graph), Storage pool (usage, free space, health, scrub/resilver progress), Alerts (count and alert text), App (state, start/stop/open, colour from the app icon).
- Connects to TrueNAS 25.04+ over a secure WebSocket with an API key. Live stats come from TrueNAS's real-time feed; pools, alerts and apps are polled.
- Neighbouring keys of the same kind join into bigger displays. The AKP153E's key order is corrected.
- install.bat and uninstall.bat (keep settings). Runs on the Ajazz software's own Node 20.
- Test kit: fake Ajazz host, fake TrueNAS (self-signed HTTPS/WebSocket, healthy and problems scenarios), deck preview images.
- Installed on the author's PC by copying the files in directly.
