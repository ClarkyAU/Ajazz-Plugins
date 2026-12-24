# Changelog

## 1.2.1 - 25 Dec 2026
- The Update button looks for the newest version at the moment you press it. It used to install the one found by the last daily check, which could be an older one.

## 1.2.0 - 24 Dec 2026
- Installs, updates and removes without PowerShell, with the same small program (`update.exe`) as the author's other plugins.
- The patch is added to a copy of the Soundpad plugin's folder, which then takes the place of the old one. If anything goes wrong halfway, the plugin is as it was.
- If an update fails while the plugin keeps running, the settings panel gives the reason instead of "the installer did not start".
- Removed: `restore-original.bat`, `README-PATCH.txt` and the scripts. The Ajazz Plugin Store installs the patch, also after a store update of the Soundpad plugin, and takes it out again.

## 1.1.0 - 24 Dec 2026
- New **Update** button in the settings of every key: it checks GitHub for a new version and installs it, and puts the old version back if anything goes wrong.
- The installer adds the Version row to the end of the store plugin's settings panels. Uninstalling takes it out again and leaves the panels exactly as they were.
- `restore-original.bat` now removes the whole patch, not only the manifest change.

## 1.0.0 - 13 Nov 2026 (release package)
- Added `install.bat` / `uninstall.bat` (with install.ps1 / uninstall.ps1). The installer patches the installed store plugin, keeps its original manifest, and refuses a store version it doesn't know. The uninstaller puts the original back.
- Added installer tests (run under PowerShell 7). The helper itself is unchanged.

## 1.0.0 - 20 Oct 2026
- First version. A Node helper starts the store plugin's `SoundpadPlugin.exe` and passes everything through. Before each Play Sound press it gets Soundpad's current list from the exe, finds the key's sound by name and corrects the saved number.
- Same-named sounds: remembers which copy a key uses.
- A sound no longer in Soundpad shows a warning on the key instead of playing a wrong sound.
- If the list doesn't arrive within 1.5 s, the press plays the saved number as before.
- Installed by hand on the PC and confirmed working on the real hardware the same day.
