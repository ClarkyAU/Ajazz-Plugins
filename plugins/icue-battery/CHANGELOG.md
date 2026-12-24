# Changelog

Newest first.

## 1.2.1 - 2026-12-25

- The Update button looks for the newest version at the moment you press it. It used to install the one found by the last daily check, which could be an older one.

## 1.2.0 - 2026-12-24

- Much lighter: reading iCUE no longer uses PowerShell, and the memory that grew for as long as the Ajazz software was open is fixed.
- Reading the icon near the clock used to search the whole taskbar every second, which leaked memory in the plugin and in Explorer. The icon is now found once and only its own text is read.
- `icue.exe`, a small program that is part of the plugin, replaces the PowerShell helper. On the author's PC it uses about 11 MB instead of 157 MB, and a tenth of the processor time.
- Keys, the settings panel and the saved readings are only updated when something changed. An open list in the settings panel no longer closes by itself.
- Everything is checked less often while none of the plugin's keys are on the deck.
- The three questions that wake the receiver up no longer wait half a second each for a reply that was already there.
- While iCUE is closed, the Setup key no longer switches between "Starting" and "Turn on iCUE SDK".
- Removed: `install.bat`, `uninstall.bat` and the PowerShell scripts. The Ajazz Plugin Store and the Update button install the plugin.
- The log is shorter and at most half as large. 42 tests, run side by side.

## 1.1.0 - 2026-12-24

- New **Update** button in the settings of every key: it checks GitHub for a new version and installs it, and puts the old version back if anything goes wrong.
- The installer puts the new version in place whole: if a file is in use, the old version stays as it was. Saved files with very long paths are kept too.
- The Setup key's settings show the plugin's version under Version, no longer next to iCUE's.

## 1.0.1 - 2026-12-24

- The USB receiver is now really checked at the interval you choose. Every request used to wait up to 24 seconds, because reading and writing shared one handle and Windows made the write wait for the pending read.
- The receiver's charge reply (1 or 2) is no longer taken for a battery level of 0.1 or 0.2 percent, which showed as 0.
- The saved default device and check interval are no longer replaced by the defaults when the Setup key appears before the saved settings arrive.
- The charging guess for a PC without a receiver works again. The helper left out the time stamp it depends on; the tests missed it because the fake helper sent one.
- If PowerShell cannot be started at all, the plugin tries again, and pressing the Setup key does too.
- An unclear charge reply no longer counts as "not charging".
- "Search again" subscribes to iCUE's connect and disconnect events again.
- Removed the "Charge request answered" log line (about two thirds of the log) and the unused property scan.
- iCUE logs its harmless warning more often than before, because the checks now happen on time.
- 4 new tests (36 in total).

## 1.0.0 - 2026-10-26

First version. It was built and tested over 24-26 Oct 2026 and installed on the author's PC as it grew; there were no separate releases before this one.

- Battery key: a picture of the device, the real battery percentage (iCUE's own app only shows Low/Medium/High), a bar and the model name. It goes red and flashes at or below a warning level (default 20 percent, can be turned off per key).
- Microphone (on or muted) and connection keys. Neighbouring keys fill in Battery, Microphone and Connection in reading order; each key has "Shows", "Join with neighbouring keys" and "Device" settings.
- Setup key: shows the iCUE connection, picks the default device, and has "Check every 5/10/30/60 seconds". Other keys say "Add the Setup key" or "Finish the Setup key" until it is done.
- Charging: the battery key turns blue with a bolt, says "Charging", and the bar fills up and repeats. It reads iCUE's tray icon text (real time), then the headset's USB receiver (20-40 seconds behind), and only on a PC with no receiver it guesses from iCUE's battery value disappearing.
- Headset switched off: the last reading stays on the key, greyed, with "Not found". Detected from the tray text disappearing, the iCUE SDK's "disconnected" event, or the receiver not answering.
- Sidetone, surround sound and equaliser were built first and then removed, because they were not wanted.
- Installer: install.bat and uninstall.bat (uninstall keeps settings). Needs nothing installed: it runs on the Node 20 inside the Ajazz software and the PowerShell that comes with Windows.
- Test kit: a fake Ajazz host and fake helper, 32 tests on Node 20.8.1, checks on every key picture, and whole-deck preview images.

Found and fixed while building:
- Pressing the cable in made no change at first: the receiver's charge answer was matched against a heartbeat reply instead of a property reply.
- The receiver also forwards iCUE's own replies, which could be read as the charge flag. A changed value now has to be seen twice in a row.
- A long scan of receiver properties blocked the charge check for 40 minutes. The scan was removed.
- "Charging" was shown for a headset that was switched off, because its battery value also disappears. The guess now only applies on a PC with no receiver at all.
- A stale "disconnected" mark kept the key on "Not found" after the headset came back. A live battery reading now overrides it.
- Tray text with line breaks made the helper's messages invalid, so the plugin ignored them and showed "not connected". The text is cleaned first.

Known gaps:
- The Setup panel does not yet tell you to switch on iCUE's "Enable Battery Gauge in Notification Area" (needed for the instant charging signal; the tray text is English iCUE only).
- The key going grey the moment the tray text disappears was installed but not yet checked on the real headset.
- Tried only with an HS80 MAX Wireless. Other Corsair devices should show battery percentage but charging and off detection are untested.
