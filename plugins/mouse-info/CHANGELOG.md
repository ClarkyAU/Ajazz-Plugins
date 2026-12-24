# Changelog

Newest first. Versions up to 1.3.0 were built, tested and installed on 21 Oct 2026.

## 1.5.1 - 2026-12-25

- The Update button looks for the newest version at the moment you press it. It used to install the one found by the last daily check, which could be an older one.

## 1.5.0 - 2026-12-24

- Much lighter: `mouse.exe`, a small program that is part of the plugin, listens to the mouse. It replaces PowerShell and needs a fraction of its memory.
- Windows now tells the plugin when a mouse is connected or disconnected, so the key changes at once. It used to look every 3 seconds.
- Keys, the settings panel and the saved level are only updated when something changed. An open list in the settings panel no longer closes by itself.
- Glorious Core's files are only read while a Profile key is on the open page.
- Fixed: after a restart with the mouse on its cable, the battery key showed an old level instead of Charging.
- Fixed: if the listener could not start, it was started again every few seconds for as long as the Ajazz software was open. It now waits longer each time.
- The log is much shorter: the same message from the mouse is no longer written each time.
- Removed: `install.bat`, `uninstall.bat` and the PowerShell scripts. The Ajazz Plugin Store and the Update button install the plugin.

## 1.4.0 - 2026-12-24

- New **Update** button in the settings of every key: it checks GitHub for a new version and installs it, and puts the old version back if anything goes wrong.
- The installer puts the new version in place whole: if a file is in use, the old version stays as it was. Saved files with very long paths are kept too.

## 1.3.0 - 2026-10-21

- Back to listen-only: the plugin never sends the mouse anything.
- On the USB cable the battery key now shows **Charging / On cable** instead of an old number, because the mouse reports nothing over the cable.

## 1.2.0 - 2026-10-21 (test build)

- Tried asking the mouse for its battery while on the cable, using the request Glorious Core sends to its other products. The mouse accepted the request but never answered (Windows error 121, timeout), so it was removed again in 1.3.0.

## 1.1.0 - 2026-10-21

- Trimmed to the basics the user wanted: the Mouse key shows **Battery**, **Connection** or **Profile**. Removed the battery history graph, time left and mouse picture.
- New Profile key: profile number, framed in that DPI setting's colour, with DPI or polling rate underneath. Read from Glorious Core's saved settings.
- On the cable: shows Charging (the mouse does not report it, so it is worked out from the connection).
- "Receiver" is now called "Wireless".

## 1.0.0 - 2026-10-21

First full version. Battery (confirmed on hardware: 21 percent on the receiver), time left, battery graph across keys, connection and mouse picture keys, Setup key, Bluetooth battery through Windows. Listens to the mouse alongside Glorious Core.

## 0.1.0 - 2026-10-21 (probe)

Read-only diagnostic build: listed how the mouse appears to Windows and copied Glorious Core's code into the plugin folder so the battery message could be found. Later versions delete those files on start.
