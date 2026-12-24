# System Vitals — Ajazz AKP153E / Stream Dock plugin

Live readings from the PC the Stream Dock software runs on: CPU, memory, graphics
cards (NVIDIA, AMD, Intel — temperatures included), disks, network, battery, and any
sensor from HWiNFO or LibreHardwareMonitor. Windows 10/11. Nothing to install
besides the plugin.

Plugin ID `com.clarkyau.sysvitals`, author clarkyau.

## Key types

| Key | Can show |
|---|---|
| CPU | Load, Temperature, Clock speed, Power, Cores, Graph, Busiest app |
| Memory | Used (percent), Amount used, Free, Committed, Graph, Biggest app |
| GPU | Load, Temperature, Hot spot, Video memory, Power, Fan, Clock speed, Graph |
| Disk | Activity, Read speed, Write speed, Read + write, Space used, Free space, Graph |
| Network | Download + upload, Download, Upload, Adapter and link speed, IP address, Graph |
| System | Overview (CPU/RAM/GPU), Uptime, Battery, Processes, Graph |
| Sensor | Any HWiNFO / LibreHardwareMonitor reading as a value or graph |
| Setup | Which sensor app is used and whether it works; press to start it / open it |

Neighbouring keys of the same type join into one display (main keys and the side
screen never join). Every key has a **Shows** setting (Automatic picks from the
key's position) and a **Join with neighbouring keys** option. Neighbouring keys
showing Graph (or CPU Cores) share one picture. Display options (units, which
GPU/drive/adapter/sensor, graph length, what a press does) are saved per key.
The **Setup** key holds the only plugin-wide settings: which sensor app to use
(Automatic, LibreHardwareMonitor, HWiNFO, or built-in only), how to read
LibreHardwareMonitor (its web server, this PC only, or its log file) and the web server port. Its settings panel has an **Install LibreHardwareMonitor** button.
Keys that need a sensor app (CPU temperature/power, Sensor) say "Add the Setup key"
or "Finish the Setup key" until one is working.

### Install LibreHardwareMonitor button

Runs `helper/install-lhm.ps1` elevated (one Windows permission prompt). The elevated
command reads the script once, compares it with the checksum built into the plugin and
runs exactly what it read, so another program cannot swap it. The script downloads the
latest `LibreHardwareMonitor.zip` from its official GitHub releases, checks it against
the checksum GitHub publishes, copies it to `C:\Program Files\LibreHardwareMonitor` (keeping an existing config),
sets it up for the chosen way of reading it — **web server**: `runWebServerMenuItem=true`,
`listenerIp=127.0.0.1` (this PC only), `listenerPort`; **log file**: `logSensorsMenuItem=true`,
2-second interval, one file a day, plus a daily task deleting logs older than 2 days —
and start minimised to the tray, installs PawnIO (checksum and signature checked;
LibreHardwareMonitor needs it to read the CPU) if missing, registers the same
"LibreHardwareMonitor" logon task its own "Run On Windows Startup" option uses, and
starts it. Downloads and progress live in `C:\Program Files\LibreHardwareMonitor.setup`,
which only administrators can change; it is removed at the end. The plugin then reads `http://127.0.0.1:<port>/data.json` every 2 s
(RawValue fields), or the newest line of the newest `LibreHardwareMonitorLog-*.csv`
(only the file's last 64 KB). Changing the choice later shows an **Apply** button that
runs the same script with `-ConfigOnly` (no download). Current LibreHardwareMonitor
versions no longer publish WMI; the WMI reader is kept for older versions.

## Where the readings come from

All of these are built into Windows or the graphics driver:

- **Performance counters** (PDH, added by English name so any Windows language
  works): CPU load and per-core load, clock speed, disk activity and speed, GPU
  load and video memory per adapter, processes, busiest apps.
- **D3DKMT** (what Task Manager uses): graphics card list, memory size, and the
  GPU temperature/fan on WDDM 2.9+ drivers for any vendor.
- **NVIDIA NVML** (`nvml.dll`, part of the NVIDIA driver): temperature, power and
  limit, fan, clocks. If it can't be loaded, the plugin falls back to
  `nvidia-smi`.
- **AMD ADL** (`atiadlxx.dll`, part of the AMD driver): edge and hot-spot
  temperature, memory temperature, power, fan, clocks.
- **.NET**: network adapters (speed, IP, traffic), drives (space).
- **Win32**: memory, battery, uptime.
- **Optional**: HWiNFO shared memory and LibreHardwareMonitor/OpenHardwareMonitor
  WMI, for CPU temperature/power and the Sensor key. Without them, the CPU
  temperature falls back to an ACPI thermal zone, but only one whose value
  actually changes (many desktops report a fixed fake value).

The helper (`helper/vitals.cs`, built to `plugin/vitals.exe`) uses the .NET Framework
that is part of Windows. The plugin writes one line to it whenever its keys need other
things: `need gpu cores drives procs top sensors hwinfo wmi apps` (any of these). It
prints one JSON line per second with only that, plus `info`, `drives`, `adapters` and
`sensors` lines when they change, and stops when its input closes.

## Building

Requires Windows, Node 20 and npm. The C# compiler that comes with Windows builds `vitals.exe`.

```
npm install
npm run build      # dist/com.clarkyau.sysvitals.sdPlugin (single bundled plugin/index.js)
npm test           # build + end-to-end tests against the fake host, previews in test/out/
npm run release    # build, then both zips in ../releases and ../latest.json (merging it publishes the update)
```

## Tests

`test/run-tests.js` starts the built plugin exactly like the Ajazz software does
(`-port -pluginUUID -registerEvent -info`) against `test/fake-host.js`, which
places keys using the AKP153E's hardware-order coordinates. `test/fake-collector.js`
stands in for `vitals.exe` with a few made-up PCs (NVIDIA desktop with HWiNFO,
AMD+Intel laptop with battery, older PC without sensors that needs `nvidia-smi`, faked
by `test/fake-nvidia-smi.js`, and a helper that fails). The scenarios run at the same time.

Every image the plugin sends is checked by `test/check-svg.js`:
no `#` or `%`, no `url()`/gradients/filters, rgb colours, 144×144, no
whitespace at the edges of text runs, no text under 19 px, and text measured
with a real font must stay inside its own key. Previews of the whole deck are
written to `test/out/*.png`.

`updater/update-test.js` tests the Update button.
`updater/` is shared with other plugins: see `shared/updater/README.md` in the repo.

## Files on the PC

`%APPDATA%\HotSpot\StreamDock\plugins\com.clarkyau.sysvitals.sdPlugin`

- `plugin.log` — the plugin log (moves to `plugin.log.1` at 512 KB)
