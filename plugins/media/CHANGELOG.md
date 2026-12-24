# Changelog

Newest first.

## 2.3.1 - 2026-12-25

- The Update button looks for the newest version at the moment you press it. It used to install the one found by the last daily check, which could be an older one.

## 2.3.0 - 2026-12-24

- Installs and updates without PowerShell, with the same small program (`update.exe`) as the author's other plugins.
- If an update fails while the plugin keeps running, the settings panel gives the reason instead of "the installer did not start".
- Removed: the installer and its scripts. The Ajazz Plugin Store and the Update button install the plugin.
- Removed: moving keys over from the versions before 2.0.0 (`dev.nowplaying.deck`, and the single Now Playing key), which were never on GitHub.

## 2.2.0 - 2026-12-24

- Uses much less memory: a small built-in helper program replaces the PowerShell script.
- The helper (`media.exe`, 16 KB, source in `source/helper/media.cs`) reacts when Windows reports a change instead of asking every 0.4 s. Side by side with Spotify playing: 22 MB instead of 89 MB, and too little CPU to measure instead of about 3 ms per second.
- If `media.exe` cannot run (blocked by an antivirus, for example), the plugin switches to the PowerShell script by itself.
- The cover is no longer read 12 times after every song change: checking stops once a new cover has been seen twice.
- The list of ignored browsers and chat apps is now in `ignored-apps.txt`.

## 2.1.1 - 2026-12-24

- Much lighter on the PC, and fixes for album art, joined keys and the installer.
- Long names are drawn once and then slid along, instead of being redrawn 6 times a second. In a side-by-side test on one PC the plugin's CPU use fell from about 76 to 13 ms per second while playing.
- While the music is paused, a long name finishes its pass and then rests, so a paused deck uses next to no CPU (it was about 63 ms per second).
- Album art over several keys is decoded and drawn once, not once per key. The plugin file shrank from 351 KB to 128 KB (`jpeg-js` and `pngjs` are no longer bundled).
- "Title – artist (one line)" is no longer cut off at the right edge.
- "Use on all keys" copies looks only, no longer what pressing a key does.
- A new song's time starts at 0 instead of briefly showing the last song's position.
- Late album art is still picked up for about a minute after a song starts.
- More browsers are ignored (Opera GX, Arc, Zen, Comet, Thorium, Helium and others), without catching players whose names merely contain "opera" or "arc".
- Romanian ș and ț and the Khmer, Tibetan, Myanmar, Ethiopic, Cherokee and Mongolian scripts are drawn.
- A colour being picked in the panel is no longer undone by the update check.
- Settings are no longer saved again each time a page appears.
- Installer: only closes the Ajazz software, its plugins and this plugin. It swaps the new version in whole, so a failed install leaves the old version working and starts the software again. The old `dev.nowplaying.deck` plugin is kept when a profile page had to be skipped.

## 2.1.0 - 2026-12-24

- Update button: the settings panel shows when a newer version is on GitHub and installs it with one click.
- The plugin checks `latest.json` in this repo 20 seconds after it starts and then once a day. Nothing is downloaded or installed until the button is pressed.
- A download is checked (sha256, right plugin, right version) before anything changes, and the old version is put back if the installer fails.
- `npm run package` writes the release zips and `latest.json`, and works on Windows without packing `node_modules`.

## 2.0.1 - 2026-12-24

- Only player apps are shown and controlled. Web browsers and chat apps (Telegram, WhatsApp, Discord) are ignored; the list is `$ignoredApps` in `media.ps1`.
- Titles in Japanese, Chinese, Korean, Cyrillic, Greek, Arabic, Hebrew, Thai and other scripts are drawn with Windows fonts instead of "?" boxes. Emoji show in one colour.
- Covers that are not JPEG or PNG are converted when Windows can open them. A cover that cannot be read no longer leaves the previous song's cover up.
- Time and progress no longer jump when pausing or resuming.
- The play/pause icon goes back after 2.5 s if the player ignores the press.
- Joined Track Info and Progress Bar keys share one look: changing one changes them all.
- "Use on all keys" no longer copies time left / time played.
- Pressing a key while the Windows helper is down restarts it at once instead of losing the press.
- The old `dev.nowplaying.deck` folder is kept when the profiles cannot be read.
- Source: `npm install` works on Windows (the Linux Node used by the tests is now optional).

## 2.0.0 - 2026-10-24

Rebuilt to the project rules under the new ID `com.clarkyau.nowplaying`, after "settings are mixed across keys" and "text scrolling across keys doesn't work" feedback.

- One action per key type: Album Art, Track Info, Time, Progress Bar and six button keys. Each key's panel shows only its own options.
- Album Art on its own keys, with neighbouring keys sharing one big picture, or Stand alone for the whole cover.
- Track Info keys side by side form one strip: names that fit sit still, longer names scroll across all the keys together with a pause at the start. Speed is slow, normal, fast or off.
- Time key (left or played) and Progress Bar keys that share one bar.
- All keys drawn as PNG with the Barlow font (resvg), so spacing is exact.
- "Use on all keys" button for a matching look.
- Installer moves keys and settings from `dev.nowplaying.deck` and from the earlier single "Now Playing" key, keeps a backup of the original page, and removes the old plugin only when no page still uses it.
- Test kit: fake host with AKP153E key order, fake player, panel test in Chromium, installer test under PowerShell 7.

Known gaps:
- Real-deck behaviour of this version (scrolling, side screen, cover art from each app) not yet confirmed; the migrated Music page used default settings for keys that had none.
- Installed on the author's PC on 24 Oct 2026. The plugin log after the restart had not been read when this was pushed.

## 1.x - Oct 2026 (as `dev.nowplaying.deck` and the single "Now Playing" key)

First builds, made and installed as they grew; there were no separate releases.

- Album art across several keys, title and artist across several keys, and control buttons, using Windows' media controls with no sign-in.
- Stylish line-icon buttons, scrolling text, stacked or one-line title and artist, and a settings panel.
- Installer made one click (`install.bat`).
- Found and fixed along the way: spaces missing in text (the software drops spaces at the edges of text pieces; fixed by drawing PNG), art and text landing on the wrong keys (key positions arrive in hardware order), a scrolling pause that froze the text, and a cover-art read error in PowerShell (fixed with reflection and a DataReader fallback).
