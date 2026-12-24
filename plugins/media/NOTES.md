# Media plugin (Windows now-playing / controls) — decisions & findings

Moved here from plugin-lessons.md on 2026-10-24. Add decisions as we make them.

## Reading what is playing (no install needed)
- Windows GlobalSystemMediaTransportControlsSessionManager gives title, artist, album, app, play state, timeline and cover.
- WinRT from PowerShell is untyped: use reflection for AsTask / GetResults. Fallback for the cover: DataReader.
- Position updates are sparse: extrapolate between reports and correct when a new one arrives.

## Controls
- Play/pause/next/previous go through the media session.
- Volume and mute use keybd_event.

## Cover colour
- Shrink the cover to 64 x 64, count pixels in hue bins, use the strongest bin.

## Now Playing 2.0.0 (com.clarkyau.nowplaying) decisions
- One action per key type (Album Art, Track Info, Time, Progress Bar, six buttons); the panel shows only that type's options. Owner complained when settings were mixed.
- Track Info strip: neighbouring Track Info keys on a row form one strip. Fits one key → still text; too long → shrink to about 80 %, then scroll across all keys with faded edges. One shared clock, speeds 40/70/120 px/s, 1.8 s hold. This is the owner-approved exception to "text stays in one key" (said in chat, 2026-10-24).
- All keys are drawn as PNG with resvg and the Barlow Semi Condensed font; the SVG route lost spaces (tspan edge whitespace is stripped).
- Album Art and Progress Bar share one picture across neighbouring keys, treating 28 px between keys as hidden.
- No account, so no Setup key.
- Until 2.2.0 the installer moved keys of the versions before 2.0.0 over (`dev.nowplaying.deck.*`, `com.clarkyau.nowplaying.display`) and kept a backup of each page in `migration-backup`. Those versions were never on GitHub and the owner's keys have moved, so 2.3.0 no longer does this. The backup folder is still kept by updates.
- Installed on the PC 2026-10-24 by writing files straight into the plugin folder and the Music page manifest.

## Running lean (2.1.1)
- Owner wants the plugin to run as lean as possible (said in chat, 2026-12-24).
- Parsing and drawing an SVG costs about 5 ms for a text key; copying ready pixels and compressing them costs a fraction of that. So `raster.js` keeps "sheets" (a whole name, the whole cover) and `keyPng` only copies parts of them. Sheets, widths and borrowed fonts are dropped at every new song.
- Scrolling runs only while something is playing. When paused, the current pass finishes and then no timer runs.
- Tried and dropped, no measurable gain: lazy WebAssembly compilation, smaller V8 or .NET heaps, leaving out the C# compile in `media.ps1`. Most of the helper's memory is Windows PowerShell itself.

## The helper program (2.2.0)
- Owner asked to replace the PowerShell helper to save memory (said in chat, 2026-12-24).
- `helper/media.cs` is compiled by the C# 5 compiler inside Windows, against the Windows metadata in System32: no SDK needed. `AsTask()` does not compile that way, so `Get` waits on `Completed` itself.
- `media.exe` is not signed. `media.js` falls back to `media.ps1` if it is missing, cannot start, or stops before saying what is playing. `plugin.log` says which one runs.
- `media.ps1` must stay in the package: it is the fallback, and the updaters of 2.1.x and 2.2.0 refuse a download without it.
- After a push GitHub can serve the old `latest.json` for up to 5 minutes, so wait before trying the Update button.

## Updates from GitHub (2.1.0, shared since 2.3.0)
- Owner chose an Update button over fully automatic updates, and later asked for the installer and updater the other plugins use (both said in chat, 2026-12-24). That code is in `shared/updater/`: change it there and run `node shared/updater/sync.js`. This plugin's own part is `source/updater/plugin.json`.
- **Pushing `latest.json` to main publishes the version** to every installed copy. Order: raise the version in `package.json`, add the CHANGELOG section (its first bullet becomes the note in the panel), `node tools/make-manifest.js`, `npm run release`, `npm test`, commit, push.
- Never change a zip that has been pushed: installed copies compare its sha256. Raise the version instead.
- The download address is built from the version, never read from `latest.json`. The sha256 catches damage, not a hacked GitHub account: keep two-factor sign-in on.
- 2.1.0 to 2.1.1 through the button worked on the owner's PC (2026-12-24). 2.2.0 to 2.3.0 is only tested in a pretend plugins folder.

## Now Playing 2.0.1 decisions
- Owner only wants player apps, not browsers (said in chat, 2026-12-22). `Get-PlayerSession` uses Windows' current session unless it is on the ignore list, then any other player, playing first. With only an ignored app open, play/next/previous do nothing, because a media key would control that app.
- Firefox-based browsers (Firefox, Zen) register as a 16-digit code, for example Zen = F0DC299D809B9700, so any such code is ignored.
- resvg gets Windows fonts only for keys that need them, so normal keys draw as fast as before.
- Position is kept as an anchor (position + time). A status change without a new position carries on from what is shown.

## Known issues / not yet confirmed on hardware
- Scrolling across the two Track Info keys, side screen, cover art from each app.
- The plugin log after the first restart was not read.
- Migrated keys used default settings where the old plugin had none saved (v1 settings were meant to be read from its log; log was "none").

## On GitHub
On GitHub: plugins/media/, v2.0.0, 2026-11-13
