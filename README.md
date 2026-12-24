# Ajazz Plugins

Plugins for the **Ajazz AKP153E** and its "Stream Dock AJAZZ Global" software (3.10.x). They need Windows 10 or newer.

| Plugin | What it does | Download |
|---|---|---|
| [**Bambu Monitor**](plugins/bambu-monitor) | Bambu Lab printer status, temperatures, filament and controls | [2.2.0](https://github.com/ClarkyAU/Ajazz-Plugins/raw/main/plugins/bambu-monitor/releases/com.clarkyau.bambumonitor-2.2.0.zip) |
| [**iCUE Battery**](plugins/icue-battery) | Real battery percentage of a Corsair headset | [1.1.0](https://github.com/ClarkyAU/Ajazz-Plugins/raw/main/plugins/icue-battery/releases/com.clarkyau.icuebattery-1.1.0.zip) |
| [**Mouse Info**](plugins/mouse-info) | Wireless mouse battery, connection and profile | [1.4.0](https://github.com/ClarkyAU/Ajazz-Plugins/raw/main/plugins/mouse-info/releases/com.clarkyau.mouseinfo-1.4.0.zip) |
| [**Moza R5 Work Mode**](plugins/moza-r5-work-mode) | Switches a Moza R5 wheel base between Standby and Work | [0.6.0](https://github.com/ClarkyAU/Ajazz-Plugins/raw/main/plugins/moza-r5-work-mode/releases/com.clarkyau.mozabase-0.6.0.zip) |
| [**Now Playing**](plugins/media) | Album art, title, progress and media buttons | [2.2.0](https://github.com/ClarkyAU/Ajazz-Plugins/raw/main/plugins/media/releases/com.clarkyau.nowplaying-2.2.0.zip) |
| [**Smart Home**](plugins/smart-home) | Turns Tuya / Smart Life devices on and off | [2.1.0](https://github.com/ClarkyAU/Ajazz-Plugins/raw/main/plugins/smart-home/releases/com.clarkyau.smarthome-2.1.0.zip) |
| [**Soundpad patch**](plugins/soundpad) | Makes the Ajazz store's Soundpad plugin play the right sounds | [1.1.0](https://github.com/ClarkyAU/Ajazz-Plugins/raw/main/plugins/soundpad/releases/com.hotspot.soundpad-patch-1.1.0.zip) |
| [**System Vitals**](plugins/sensors) | CPU, memory, graphics card, disks, network and sensors | [1.3.0](https://github.com/ClarkyAU/Ajazz-Plugins/raw/main/plugins/sensors/releases/com.clarkyau.sysvitals-1.3.0.zip) |
| [**TrueNAS**](plugins/truenas) | Live TrueNAS stats, and starting and stopping apps | [1.4.0](https://github.com/ClarkyAU/Ajazz-Plugins/raw/main/plugins/truenas/releases/com.clarkyau.truenas-1.4.0.zip) |

Click a plugin's name for its keys, settings and what it needs.

## Plugin store

The easiest way to get them: **[download the Ajazz Plugin Store](https://github.com/ClarkyAU/Ajazz-Plugins/raw/main/store/AjazzPluginStore.exe)** and open it. It shows all the plugins and installs, updates and removes them for you. In its settings you can add other repos with plugins.

![The Ajazz Plugin Store](store/window.png)

Windows may warn about it the first time, because the program isn't signed. Click **More info**, then **Run anyway**.

## Install without the store

1. Download the plugin from the table and unzip the whole thing.
2. Double-click `install.bat` in the unzipped folder. It closes the Ajazz software, installs the plugin and opens the software again.
3. Drag the plugin's keys onto your deck. Settings are in the panel that opens when you click a key.

The Soundpad patch needs **Soundpad Integration** from the Ajazz store installed first.

## Update without the store

Click any of the plugin's keys and find **Version** in its settings. Press **Check for updates**, then **Update to ...**. Your keys and settings are kept.

If there's no **Version** section, your copy is from before the Update button. Install the new version once as above.

## Uninstall without the store

Double-click `uninstall.bat` in the unzipped folder. Your key settings are kept.

## Working on the plugins

See [CONTRIBUTING.md](CONTRIBUTING.md) for how the repo is laid out, the rules and how to release a version.
