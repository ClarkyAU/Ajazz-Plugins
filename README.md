# Ajazz Plugins

Plugins for the **Ajazz AKP153E** and its "Stream Dock AJAZZ Global" software (3.10.x). They need Windows 10 or newer.

| Plugin | What it does | Version |
|---|---|---|
| [**Bambu Monitor**](plugins/bambu-monitor) | Bambu Lab printer status, temperatures, filament and controls | 2.3.0 |
| [**iCUE Battery**](plugins/icue-battery) | Real battery percentage of a Corsair headset | 1.2.0 |
| [**Mouse Info**](plugins/mouse-info) | Wireless mouse battery, connection and profile | 1.5.0 |
| [**Moza R5 Work Mode**](plugins/moza-r5-work-mode) | Switches a Moza R5 wheel base between Standby and Work | 0.7.0 |
| [**Now Playing**](plugins/media) | Album art, title, progress and media buttons | 2.3.0 |
| [**Smart Home**](plugins/smart-home) | Turns Tuya / Smart Life devices on and off | 2.2.0 |
| [**Soundpad Keys**](plugins/soundpad-keys) | Plays your Soundpad sounds, and takes over the old plugin's keys | 1.0.0 |
| [**Soundpad patch**](plugins/soundpad) | Makes the Ajazz store's Soundpad plugin play the right sounds | 1.2.0 |
| [**System Vitals**](plugins/sensors) | CPU, memory, graphics card, disks, network and sensors | 1.4.0 |
| [**TrueNAS**](plugins/truenas) | Live TrueNAS stats, and starting and stopping apps | 1.5.0 |

Click a plugin's name for its keys, settings and what it needs.

## Install

**[Download the Ajazz Plugin Store](https://github.com/ClarkyAU/Ajazz-Plugins/raw/main/store/AjazzPluginStore.exe)** and open it. It shows all the plugins and installs, updates and removes them for you. Then drag a plugin's keys onto your deck: settings are in the panel that opens when you click a key. In the store's settings you can add other repos with plugins.

![The Ajazz Plugin Store](store/window.png)

Windows may warn about it the first time, because the program isn't signed. Click **More info**, then **Run anyway**.

For Soundpad, take **Soundpad Keys**. The Soundpad patch is only for keeping the Ajazz store's **Soundpad Integration**, which has to be installed first.

## Update

In the store, or in the settings of any of the plugin's keys: find **Version**, press **Check for updates**, then **Update to ...**. Your keys and settings are kept.

## Working on the plugins

See [CONTRIBUTING.md](CONTRIBUTING.md) for how the repo is laid out, the rules and how to release a version.
