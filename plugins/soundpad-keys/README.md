# Soundpad Keys

A plugin for the Ajazz "Stream Dock AJAZZ Global" software (3.10.x) on the AKP153E. It plays the sounds of your [Soundpad](https://www.leppsoft.com/soundpad/) and **brings the keys of the old Soundpad plugin over**.

- **Plugin ID:** `com.clarkyau.soundpad`
- **Version:** 1.0.1 (24 Dec 2026)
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

## Moving your keys from the old plugin

1. Install Soundpad Keys from the [Ajazz Plugin Store](../../store/README.md), and drag any of its keys onto your deck.
2. Click that key. Its settings say how many keys still use the old plugin. Press **Move them to this plugin**.
3. The Ajazz software closes, and opens again after a few seconds. The keys are where they were, with the same sounds, titles and pictures.

The old plugin stays installed. While it is, there is a **Move them back** button in the same place. A copy of every changed page is kept in the plugin's `moved-keys` folder. Either all pages are changed or none.

Keys for **Remove sound** and **Load sound list** stay with the old plugin, because this one doesn't have them. Before you remove Soundpad Keys, move your keys back: keys of a plugin that isn't there don't work.

## Tested and not tested

- 64 checks of the built plugin on Node 20.8.1, with a pretend deck and a pretend Soundpad: moved, sorted, renamed, removed and same-named sounds, holding, quick presses in a row, Soundpad closed or not answering, the settings panel, and moving keys there and back.
- Moving was also tried on a copy of the author's own pages: 88 keys on 16 pages. Only the names of the actions changed, and moving back gave exactly the same files.
- With the real Soundpad 4.0.35, without playing anything: reading the list (95 sounds). 72 of the author's 73 Play Sound keys found their sound; the other one's sound had been removed from Soundpad.
- **Not tested yet:** playing with the real Soundpad, and moving keys while the real Ajazz software is open. It is closed and opened by the same code as for updates.

## Updates

In the settings of any Soundpad Keys key, look under **Version**: press **Check for updates**, then **Update to ...**. It downloads the new version from this repo, checks it, closes the Ajazz software, installs it and opens the software again. Your keys are kept. If anything goes wrong, the old version is put back and the panel says why. It also looks for a new version by itself once a day, but never installs one without your press.

## Folders

- `source/` has the full source with the build script, tests and the pretend Soundpad (see `source/README.md`).
- `releases/` has the zips that the store and the Update button download, and the source zips.
- `NOTES.md` has decisions and findings. `CHANGELOG.md` has the versions.
