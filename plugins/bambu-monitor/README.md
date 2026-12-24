# Bambu Monitor

A plugin for the Ajazz "Stream Dock AJAZZ Global" software (3.10.x) on the AKP153E (5 x 3 keys plus the side screen). It shows what your Bambu Lab printer is doing and lets you control it, through your Bambu cloud account.

- **Plugin ID:** `com.clarkyau.bambumonitor`
- **Version:** 2.2.0 (24 Dec 2026)
- **Needs:** Windows 10 or newer, the Ajazz software and a Bambu account. Nothing else to install.

Not affiliated with Bambu Lab or Ajazz.

## Keys

Keys of the same type next to each other join up and share the information out. Every key can be set to show one thing instead, or to stand alone.

- **Setup:** sign in to Bambu here. Shows the connection; press to refresh or retry.
- **Print:** status, progress, time left, finish time, time elapsed, layer, job name, speed, alerts, or a progress bar across keys. Can flash red on alerts; press a flashing key to silence that alert.
- **Temperature:** nozzle (both on dual-nozzle printers), bed and chamber, or a graph across keys. Optional amber and red limits.
- **Filament:** filament in use, AMS slots, external spool, AMS humidity, or a whole AMS on one key.
- **Controls:** pause / resume, stop (needs two presses within 3 seconds), light and print speed.

## Good to know

- **Controls may be refused.** Bambu firmware with Authorization Control can reject commands from other apps. The key then says "Blocked by printer". Monitoring still works.
- **Signing in:** use the code Bambu emails you (also works for Google and Apple accounts), your password, or a pasted token. Only the sign-in token is stored, in the Ajazz software's own settings.
- **If a key's printer leaves your account**, the key says "Printer not found" and does nothing until you pick another.
- **Go to a page** is experimental: it opens a page as a folder, and changes made while it is open that way are not kept.

## Tested and not tested

- On the author's PC with a dual-nozzle printer: installing 2.1.6, signing in and connecting.
- Only against fakes: reconnecting, sign-in renewal, Cloudflare blocks, alerts, cleared failures and the Stop key.
- Not tested on a printer: whether it accepts the control commands, and empty AMS slots.
- `install.bat` in this zip was tested on a copy of the plugin folder only. Closing and restarting the Ajazz software uses the same steps as the other plugins here.

## Install

1. Download `releases/com.clarkyau.bambumonitor-2.2.0.zip` and unzip the whole thing.
2. Double-click `install.bat` inside it. It closes the Ajazz software, copies the plugin in and starts the software again. Your keys and sign-in are kept.
3. Drag a **Setup** key onto your deck, open its settings and sign in. Then add the other keys.

To remove it, double-click `uninstall.bat` from the same zip.

## Updates

In the settings of any Bambu Monitor key, look under **Version**: press **Check for updates**, then **Update to ...**. It downloads the new version from this repo, checks it, closes the Ajazz software, installs it and opens the software again. Your keys, sign-in and pages are kept. If anything goes wrong, the old version is put back and the panel says why. It also looks for a new version by itself once a day, but never installs one without your press. 2.2.0 is the first version with this button, so installing it is the last time you need the zip.

## Folders

- `source/`: full source with build script and tests.
- `releases/`: the installable zip and the source zip.
- `NOTES.md`: decisions, findings and known issues. `CHANGELOG.md`: version history.

HMS code list from [ha-bambulab](https://github.com/greghesp/ha-bambulab) (MIT licence, included).
