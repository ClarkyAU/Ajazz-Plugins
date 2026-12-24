# Soundpad "right sound" patch

A fix for the **Soundpad Integration** plugin from the Ajazz store, for the Ajazz "Stream Dock AJAZZ Global" software (3.10.x) on the AKP153E.

**The problem it fixes:** the store plugin's Play Sound keys remember a sound by its *position number* in Soundpad's list, not by the sound itself. When you add, remove or sort sounds in Soundpad, the numbers shift and keys play the wrong sound until you press Refresh in each key's settings.

**What the patch does:** just before each Play Sound key press, a small helper asks Soundpad where that key's sound is now (by name), fixes the saved number if it moved, then lets the press go through. If the sound has been deleted or renamed in Soundpad, the key shows a warning instead of playing a different sound.

- **Patches:** `com.hotspot.soundpad` (Soundpad Integration 1.0.260929, author hotspot). This is not a separate plugin, so it has no `com.clarkyau` ID of its own.
- **Version:** 1.2.1 (25 Dec 2026)
- **Needs:** Windows 10 or newer, the Ajazz software, Soundpad, and the Soundpad Integration plugin from the Ajazz store. Nothing else to install: it runs on the Node 20 inside the Ajazz software.

## Keys and settings

No new keys and no new settings. Your existing Soundpad keys and their settings stay exactly as they are.

- **Play Sound:** now always plays the sound you picked, even after the Soundpad list changes. The "Sound Index" in its settings panel updates itself.
- **Same-named sounds** (for example two sounds both called "output"): the key remembers which copy it uses. Giving them different names in Soundpad is still the safest.
- **Stop, Pause, Play Random, Record, Remove:** unchanged. (Remove still works by position number, as the store plugin does.)

## Install

1. Install **Soundpad Integration** from the Ajazz store first, if you haven't already.
2. In the [Ajazz Plugin Store](../../store/README.md), press **Install** next to Soundpad patch. Your keys are kept.
3. Press a Soundpad key: it plays the right sound.

**After a store update** of the Soundpad plugin, the patch is gone: install it again the same way. If the new version is different from the one this was made for, nothing is changed and you are told so.

**To remove it:** press **Remove** in the Ajazz Plugin Store. It puts the Soundpad plugin back exactly as it was.

## Updates

In the settings of any Soundpad key, look under **Version**: press **Check for updates**, then **Update to ...**. It downloads the new version from this repo, checks it, closes the Ajazz software, installs it and opens the software again. Your keys are kept. If anything goes wrong, the old version is put back and the panel says why. It also looks for a new version by itself once a day, but never installs one without your press.

## What is tested, and what needs the real hardware

Tested here (on Node 20.8.1):
- 14 helper tests against a fake Ajazz host and a fake copy of the store program (built from what its log shows), using a real sound list and real key settings from the log: moved sounds, unchanged sounds, deleted sounds, same-named copies, a stale category, Push-to-Play order, the settings panel Refresh, falling back to the saved number if the list doesn't arrive, and shutting down.
- Installing, updating and removing in a pretend plugins folder: the other files of the Soundpad plugin stay as they are, installing twice is safe, removing gives the original back exactly, and an unknown version of the plugin or a missing one is refused. Also done once with a copy of the real plugin folder from the author's PC.

Confirmed on the real PC (20 Oct 2026): the patched plugin plays the right sounds.

Not tried on the real PC yet: updating from 1.1.0 with the button.

Source and how to build/test: see `source/README.md`. Background and decisions: `NOTES.md`.
