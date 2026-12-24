# System Vitals (sensors)

A plugin for the Ajazz "Stream Dock AJAZZ Global" software (3.10.x) on the AKP153E (5 x 3 keys plus the 3-key side screen). It shows live readings from the PC the software runs on: CPU, memory, graphics card (NVIDIA, AMD and Intel, temperatures included), disks, network, battery, and any sensor from LibreHardwareMonitor or HWiNFO.

- **Plugin ID:** `com.clarkyau.sysvitals`
- **Version:** 1.4.1 (25 Dec 2026)
- **Needs:** Windows 10 or newer and the Ajazz software. Nothing else to install for CPU load, memory, graphics card, disks and network. It runs on the Node 20 inside the Ajazz software and a small Windows program of its own, `vitals.exe`. PowerShell is only used when you press **Install LibreHardwareMonitor**.
- **CPU temperature and power, fans, voltages:** Windows doesn't give these to apps. They need LibreHardwareMonitor or HWiNFO running; the Setup key can install LibreHardwareMonitor for you.
- **Made for others too:** nothing is tied to one PC. It finds the graphics cards, drives and network adapters itself and works on any Windows language.

## Keys and settings

All settings are in the Ajazz settings panel and apply as you change them. Nothing is edited by hand.

Every key (except Setup) has:
- **Shows:** Automatic (default; picks from the key's position) or a specific reading
- **Join with neighbouring keys:** on or off. Keys of the same kind next to each other join into one display; neighbouring Graph (or CPU Cores) keys share one picture. The side screen never joins the main keys.
- **Graph covers:** 1, 2, 5 or 10 minutes
- **When pressed:** Task Manager, Resource Monitor, or nothing (plus extras on some keys)

| Key | Can show | Its own options |
|---|---|---|
| CPU | Load, Temperature, Clock speed, Power, Cores, Graph, Busiest app | Temperature unit |
| Memory | Used (percent), Amount used, Free, Committed, Graph, Biggest app | |
| GPU | Load, Temperature, Hot spot, Video memory, Power, Fan, Clock speed, Graph | Which graphics card, temperature unit |
| Disk | Activity, Read speed, Write speed, Read + write, Space used, Free space, Graph | Which drive (or all), bytes or bits; press can open the drive |
| Network | Download + upload, Download, Upload, Adapter and link speed, IP address, Graph | Which adapter (or all), bits or bytes; press can open network settings |
| System | Overview (CPU, RAM, GPU), Uptime, Battery, Processes, Graph | Press can open power settings |
| Sensor | Any LibreHardwareMonitor or HWiNFO reading, as a value or a graph | Which sensor (with a search box), label, temperature unit |
| Setup | Which sensor app is used and whether it works | See below |

**Setup key**
- **Use:** Automatic (whichever sensor app is running), LibreHardwareMonitor, HWiNFO, or built-in only (no apps).
- **LibreHardwareMonitor:** read it through its **web server** (this PC only, recommended) or its **log file** (no web server; a small daily task deletes logs older than 2 days, about 50 MB a day). Web server port setting.
- **Install LibreHardwareMonitor** button (in the settings panel only, never on a key press): downloads it from its official GitHub page into Program Files, sets it up the way you chose, starts it with Windows (minimised to the tray), and installs PawnIO, the small signed driver it needs to read the CPU. Windows asks for permission once. An **Apply to LibreHardwareMonitor** button appears if you change how it's read later.
- **HWiNFO:** status and set-up steps (tick "Shared Memory Support"; the free version switches it off after 12 hours).
- Pressing the Setup key: starts LibreHardwareMonitor if it is installed but not running, or opens its page once it runs; otherwise it checks again.

CPU temperature, CPU power and Sensor keys say "Add the Setup key" or "Finish the Setup key" until a sensor app is working.

## Install

Use the [Ajazz Plugin Store](../../store/README.md): press **Install** next to System Vitals. Then drag keys from the **System Vitals** group onto your deck. The store removes it too.

For CPU temperature: add the **Setup** key, open its settings, choose how to read LibreHardwareMonitor, and click **Install LibreHardwareMonitor** (or start HWiNFO with Shared Memory Support).

## Updates

In the settings of any System Vitals key, look under **Version**: press **Check for updates**, then **Update to ...**. It downloads the new version from this repo, checks it, closes the Ajazz software, installs it and opens the software again. Your key settings are kept. If anything goes wrong, the old version is put back and the panel says why. It also looks for a new version by itself once a day, but never installs one without your press.

## How it gets the numbers

All built into Windows or the graphics driver:
- Windows performance counters (by their English names, so any Windows language works): CPU and per-core load, clock speed, disks, graphics card load and memory, processes, busiest apps.
- The graphics adapter list and temperature Task Manager uses (any brand, newer drivers).
- NVIDIA's driver library (`nvml.dll`, with `nvidia-smi` as a fallback) and AMD's driver library (`atiadlxx.dll`): temperature, hot spot, power, fan, clocks.
- .NET and Windows: network adapters, drive space, memory, battery, uptime.
- Optional: LibreHardwareMonitor (web server or log file) and HWiNFO (shared memory) for CPU temperature, power, fans and the Sensor key.

Only the readings that the keys on the deck need are collected.

## What is tested, and what needs the real PC

Tested: 156 checks pass on Node 20.8.1, against a fake Ajazz host, a fake helper with made-up PCs, a fake LibreHardwareMonitor (web server and log file), a fake installer and a fake nvidia-smi. Every key picture is checked (no "#" or "%", nothing under 19 px, text measured with a real font stays in its key), with whole-deck previews. For 1.4.0, 20,360 pictures from the old and the new version were compared: no visible difference.

Confirmed on the real PC (Ryzen 7 5700X, Radeon RX 9070 XT):
- keys are placed correctly, including the side screen (1.0.0)
- CPU, memory, disk, network and graphics card readings; `vitals.exe` gives the same values as the old helper running next to it (1.4.0)
- the AMD driver offers no CPU temperature on this PC (it only does for Ryzen chips with built-in graphics)
- LibreHardwareMonitor through its web server: CPU temperature and 251 sensors (1.4.0)

Not yet confirmed on a real PC:
- the whole Install / Apply run as administrator (the download, checksum and signature steps were tried without installing), and the log file way
- HWiNFO shared memory, NVIDIA and Intel graphics cards, laptops (battery)

## Folder contents

- `releases/` the installable build zip and the source zip
- `source/` the full source: `src/` (plugin), `helper/` (the Windows program and the LibreHardwareMonitor installer), `template/pi/` (settings panel), `updater/` (Update button and release script), `scripts/` (build), `test/` (fake host, fakes, checks, previews)
- `CHANGELOG.md` version history, `NOTES.md` decisions and findings

Build and test: `npm install`, `npm run build`, `npm test`, `npm run release` (Node 20).
