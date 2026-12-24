# Changelog

Newest first.

## 2.2.1 - 25 Dec 2026

- The Update button looks for the newest version at the moment you press it. It used to install the one found by the last daily check, which could be an older one.

## 2.2.0 - 24 Dec 2026

- Much lighter: a key is only drawn again when it looks different, memory use is lower, and the plugin does nothing while its keys aren't on the open page.
- Pictures were sent to the deck every 2 seconds, also when nothing had changed (about 60 a minute for two keys). Now they are sent only when they are different.
- The picture engine starts with the first picture, and Windows no longer starts extra threads for looking up internet addresses.
- Looking for devices on the network stops as soon as every device on your keys is connected.
- Fixed: a device that sent its first message before the device list was known was not found until the plugin started again.
- Fixed: after a command that failed, a key could show the wrong state. Any message from a device counted as "done", and quick presses put back an old value.
- Fixed: changing or forgetting the account while the device list was being fetched could use the old account, or stop with an error.
- Fixed: a name being typed in the settings panel could be overwritten, and devices on no key were shown as "Looking on network".
- Fixed: a very long name without spaces ran off the key.
- Coming back to a page shows "Connecting" for a moment, no longer "Offline" in red.
- A failed refresh is one clear line in the log.
- Removed: moving over from the first version (`dev.smarthome.tuya`), `install.bat`, `uninstall.bat` and the PowerShell scripts for them. The Ajazz Plugin Store and the Update button install the plugin.

## 2.1.0 - 24 Dec 2026

- New **Update** button in the settings of every key: it checks GitHub for a new version and installs it, and puts the old version back if anything goes wrong.
- The installer puts the new version in place whole: if a file is in use, the old version stays as it was. Saved files with very long paths are kept too.
- Updating keeps the log and the backup from the move to this plugin. Both used to be deleted.

## 2.0.0 - Oct 2026

Rebuilt to the current plugin instructions, under a new ID: `com.clarkyau.smarthome` (the first version was `dev.smarthome.tuya`).

- Setup key: the Access ID and Access Secret are entered only there, with the connection status and device count. Other keys say "Add the Setup key" or "Finish the Setup key" until it is done.
- Per-key "Shows" (Automatic by default) and "Join with neighbouring keys". Neighbouring keys of the same device join into one display; the main keys and the side screen never join. Only one key in a group shows the name.
- Display options (name, icon, colour, glow or flat) are saved per key, not globally.
- Key pictures are drawn as SVG and turned into PNG inside the plugin (resvg, bundled Barlow Semi Condensed fonts), so none of the Ajazz SVG quirks apply. Text stays inside one key; nothing under 19 px.
- Tuya local protocol 3.3, 3.4 and 3.5, with automatic version detection, UDP discovery and a network-scan fallback.
- Moving over from `dev.smarthome.tuya`: the installer renames the key IDs in the profile files (backup kept), a handover helper passes the saved account details to the new plugin, old key settings are upgraded, and the old folder is removed.
- Installer: install.bat and uninstall.bat (uninstall keeps settings). No secrets in the log.
- Test kit: protocol, cloud, end-to-end, migration and image checks, a fake Ajazz host, and Python simulators for devices and the cloud.

Found and fixed while building:
- Version auto-detect accepted 3.3 on any TCP connect. It now waits for a reply that decrypts.
- Cloud requests failed the signature check because the body was sent chunked. `Content-Length` is now set.
- A test simulator exited when its input closed. It now stays alive.
- Joined keys repeated the device name. Only one key in a group now shows it.
- Moved keys did not get their old look settings in time. They are now applied again when the handover arrives.

Found while installing (same version):
- The old plugin folder could not be deleted while the old plugin was running. The new plugin now removes it on a later start (the old folder carries a `MOVED.txt` marker).

## Before 2.0.0

Earlier version, ID `dev.smarthome.tuya`. Replaced by 2.0.0. Not kept in this repo.
