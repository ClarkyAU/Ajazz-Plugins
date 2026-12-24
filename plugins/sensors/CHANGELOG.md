# Changelog: System Vitals (com.clarkyau.sysvitals)

Newest first.

## 1.4.1 (25 Dec 2026)
- The Update button looks for the newest version at the moment you press it. It used to install the one found by the last daily check, which could be an older one.

## 1.4.0 (24 Dec 2026)
- Much lighter: Windows is read without PowerShell, only for what your keys show, and far less data is sent to the deck.
- `vitals.exe`, a small program that is part of the plugin, replaces the PowerShell helper (about 10 to 15 MB of memory instead of 46 MB). It no longer looks up network adapters every second or rebuilds its counters every 30 seconds.
- LibreHardwareMonitor's settings file (370 KB) was read every second. It is now read only when it changes, and LibreHardwareMonitor is asked less often while it isn't running.
- Joined keys and graphs: every key gets only its own part of the picture, about a quarter of the data.
- Security: the LibreHardwareMonitor installer is checked before it runs as administrator, works in a folder only administrators can change, and compares its downloads with the checksums GitHub publishes.
- Fixed: a connection to LibreHardwareMonitor that broke off halfway left the plugin waiting for ever.
- Fixed: in Automatic, a press on the Setup key started LibreHardwareMonitor even when HWiNFO was already connected.
- Fixed: the settings panel never showed where the readings come from. "n sensors (WMI)" didn't fit the key and is now "via Windows". A graphics card clock of 0 showed "No clock data".
- Fixed: several slow leaks (sensors, processes and adapters that no longer exist were remembered).
- Removed: `install.bat`, `uninstall.bat` and the PowerShell scripts for them, and duplicate files. The Ajazz Plugin Store and the Update button install the plugin.

## 1.3.0 (24 Dec 2026)
- New **Update** button in the settings of every key: it checks GitHub for a new version and installs it, and puts the old version back if anything goes wrong.
- The installer puts the new version in place whole: if a file is in use, the old version stays as it was. Saved files with very long paths are kept too.

## 1.2.0 (19 Oct 2026)
- LibreHardwareMonitor can now be read two ways, chosen on the Setup key: its web server (this PC only, recommended) or its log file (no web server).
- Log-file mode sets LibreHardwareMonitor to log every 2 seconds, one file a day, and adds a daily task that deletes logs older than 2 days.
- "Apply to LibreHardwareMonitor" button: switches an installed copy to the chosen way (one Windows permission prompt, restarts it).
- Sensor keys keep their chosen sensor when switching, because both ways use the same sensor ids.
- Not yet confirmed on the real PC.

## 1.1.0 (19 Oct 2026)
- New **Setup** key: shows which sensor app is in use and whether it is connected; choice of Automatic, LibreHardwareMonitor, HWiNFO or built-in only.
- "Install LibreHardwareMonitor" button in the Setup key's settings: downloads it into Program Files, turns on its web server for this PC only, starts it with Windows (minimised), installs PawnIO (signature checked).
- CPU temperature, CPU power and Sensor keys say "Add the Setup key" / "Finish the Setup key" until a sensor app works.
- Installing only happens from the settings panel, never from a key press.
- Not yet confirmed on the real PC.

## 1.0.0 (18-19 Oct 2026)
- First release: CPU, Memory, GPU, Disk, Network, System and Sensor keys, joined layouts, per-key settings, graphs, NVIDIA/AMD/Intel graphics card readings.
- Fix (same version): the Windows collector didn't start on the real PC because Windows PowerShell treats a C# compiler warning as an error. Fixed the line and added `-IgnoreWarnings`. Confirmed working on the real PC afterwards.
- Added: asks the AMD graphics driver for CPU temperature/power and logs every reading it offers. On the user's PC (Ryzen 7 5700X, no built-in graphics) it offers none, as expected; Ryzen chips with built-in graphics should get CPU temperature from it with no extra app.
