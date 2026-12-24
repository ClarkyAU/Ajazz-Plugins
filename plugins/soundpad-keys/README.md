# Soundpad Keys

A plugin for the Ajazz "Stream Dock AJAZZ Global" software (3.10.x) on the AKP153E. It plays the sounds of your [Soundpad](https://www.leppsoft.com/soundpad/).

- **Plugin ID:** `com.clarkyau.soundpad`
- **Version:** 1.1.0 (24 Dec 2026)
- **Needs:** Windows 10 or newer, the Ajazz software, and Soundpad. Nothing else to install: it runs on the Node 20 inside the Ajazz software. It does not need the Soundpad plugin from the Ajazz store or the [Soundpad patch](../soundpad).

## Keys

| Key | What it does |
|---|---|
| **Play Sound** | Plays a sound. Pressing it again starts the sound again. |
| **Stop** | Stops the sound that is playing. |
| **Pause** | Pauses it, or carries on. |
| **Random Sound** | Plays any sound, or any sound from one category. |
| **Record** | Records for as long as you hold the key. Soundpad adds the recording as a new sound. |

Settings of a Play Sound key: the sound (with a search box and your categories), **Only while the key is held**, and **Show the sound's name**. Titles and pictures are set in the Ajazz software, as for any key.

A key remembers its sound by name and file, not by its place in the list. So it plays the right one after you add, remove, sort or rename sounds in Soundpad. If the sound is gone, or Soundpad is closed, the key shows a warning and plays nothing.

## Install

Use the [Ajazz Plugin Store](../../store/README.md): press **Install** next to Soundpad Keys. Then drag keys from the **Soundpad Keys** group onto your deck. The store removes it too.

## Tested and not tested

- 48 checks of the built plugin on Node 20.8.1, with a pretend deck and a pretend Soundpad: moved, sorted, renamed, removed and same-named sounds, holding, quick presses in a row, Soundpad closed or not answering, and the settings panel.
- With the real Soundpad 4.0.35: reading the list, and finding the sounds of 73 real keys in it.
- **Not checked by a test:** the sound itself, holding a key, and recording with the real Soundpad.

## Updates

In the settings of any Soundpad Keys key, look under **Version**: press **Check for updates**, then **Update to ...**. It downloads the new version from this repo, checks it, closes the Ajazz software, installs it and opens the software again. Your keys are kept. If anything goes wrong, the old version is put back and the panel says why. It also looks for a new version by itself once a day, but never installs one without your press.

## Folders

- `source/` has the full source with the build script, tests and the pretend Soundpad (see `source/README.md`).
- `releases/` has the zips that the store and the Update button download, and the source zips.
- `NOTES.md` has decisions and findings. `CHANGELOG.md` has the versions.
