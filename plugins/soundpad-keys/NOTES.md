# Soundpad Keys (com.clarkyau.soundpad): decisions and findings

## Decisions
- 2026-12-24: a rewrite from scratch, like the other plugins and lean. The old plugin (`com.hotspot.soundpad` with our patch) stays installed and in the repo. The author's 88 keys were moved over with their settings and places by a button in 1.0; after that it was taken out (1.1.0), because nobody else needs it.
- No program of its own runs beside Node: Node can open Soundpad's pipe itself.
- Settings have the old plugin's names (`SoundSelect`, `CategorySelect`, `PTPModeCheck`, `ShowTitleCheck`), and the pictures of Play Sound and Stop its file names (`Images/sound`, `Images/stop`). **Keep these names:** the author's keys came from there and still use them. Other old settings in those keys (`SoundIndexInput`, `Patch...`) are ignored. `File` is new: the sound's file, saved when a key is first pressed or chosen.
- Left out: Remove sound and Load sound list. The author has no such keys. Removing a sound with a key is risky, and Soundpad's documentation has no command for loading a list.
- Same-named sounds: the file tells which. Without a file the category, and then the first one in the list.
- Ideas that were not built: opening Soundpad when a key is pressed while it is closed, and "press again to stop".

## Soundpad's remote control
From Soundpad's own documentation and example (https://www.leppsoft.com/soundpad/help/manual/tutorial/rc). Used here:
- Pipe `\\.\pipe\sp_remote_control`. Write a command as text, without a line end. The answer is `R-200` (done), `R-404` (not found) and so on, one word, or XML.
- `GetCategories(true, false)`: the categories with their sounds. The first one has `type="1"`: "All sounds", hidden and empty unless it is shown in Soundpad. `GetSoundlist(4, 4)`: only sound 4. Places count from 1.
- `DoPlaySound(4)`, `DoStopSound()`, `DoTogglePause()`, `DoPlayRandomSound(true, true)`, `DoPlayRandomSoundFromCategory(3, true, true)` (speakers, microphone), `DoStartRecording()`, `DoStopRecording()`.
- Seen with Soundpad 4.0.35 on 24 Dec 2026: 0.2 ms for a short answer and 4 ms for the whole list (26 KB for 95 sounds). A place after the end gives an empty `<Soundlist/>`, not `R-404`. The places in `GetCategories` and `GetSoundlist` are the same numbers.
- The example warns that commands in the same millisecond can break the pipe, so we wait for each answer and at least until the next millisecond.
- A press asks for the one place where the sound was. Only if another sound is there now does it ask for the whole list.

## The Ajazz software
- Pages are `profiles\...\manifest.json`, 4 spaces, with the picture as `Images/sound` when the key has no picture of its own. They can only be changed safely while the software is closed.
- The old plugin's program sends `setState` after every press because the software switches a key with two states by itself. `DisableAutomaticStates` makes that unnecessary.
- Starting a second copy of the patched old plugin stops the first one's program (the software starts it again at once). So don't test with it on a PC where it is installed.

## Memory, 24 Dec 2026
| | Old plugin with the patch | Soundpad Keys |
|---|---|---|
| Programs | 2 | 1 |
| RAM in the Ajazz software | 16 MB | 16 MB (1.0.0, soon after it started) |
| RAM with a pretend deck | not measured | 11 MB |
| On the disk | 57 MB | 0.25 MB |

The difference between 16 and 11 MB is not explained yet. Opening the settings is not the cause (tried with 1.0.0 and 1.1.0). Measure 1.1.0 in the Ajazz software after a few hours. From a press to the command at Soundpad takes about 2 ms.
- `fs.rm` with a callback starts four helper threads that stay and reserve 32 MB, like all of Node's file functions without `Sync`.
- A connection of our own instead of the `ws` library saved less than 1 MB, so we kept `ws` like the other plugins.
