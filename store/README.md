# Ajazz Plugin Store

A small Windows program that installs, updates and removes the plugins in this repo. [Download it](https://github.com/ClarkyAU/Ajazz-Plugins/raw/main/store/AjazzPluginStore.exe) and open it: nothing else has to be installed.

![The store](window.png)

- Everything it shows comes from GitHub each time it opens: the list, the versions and the downloads. A new plugin or version shows up without a new download of the store.
- Click a plugin for what is new, its settings page on GitHub and Remove.
- Each download's checksum is compared with the plugin's `latest.json` before anything is installed.
- It runs the plugin's own installer, so saved files are kept the same way. The Ajazz software closes once and opens again, however many plugins you pick.
- What it did in its last run is in `%TEMP%\AjazzPluginStore.log`.

## Settings

| Setting | What it does |
|---|---|
| Repos | Where plugins come from. `ClarkyAU/Ajazz-Plugins` is the default: it can be turned off, not removed. |
| Open the Ajazz software again | Off: it stays closed after installing. |
| Plugins folder | Only needed if the Ajazz software keeps its plugins somewhere else. |
| Bigger tiles | Larger pictures in the list. |

They are kept in `%APPDATA%\AjazzPluginStore\settings.json`.

### Other repos

Add one as `owner/name` or with its GitHub address (`https://github.com/owner/name/tree/branch` for a branch). **Plugins are programs that run on your PC, and the store can't tell whether they are safe. Only add repos from people you trust.**

If two repos offer the same plugin, the one higher in the list is used, so another repo can't replace a plugin of this one while this one is on.

To make your own repo work with the store, it needs the same folders as this one:

```
store/catalog.json                       the list, see below
store/icons/<id>.png                     a picture per plugin
plugins/<id>/latest.json                 {"version": "1.0.0", "sha256": "<of the zip>", "notes": "<what is new>"}
plugins/<id>/releases/<zip>-<version>.zip
```

## The Windows warning

The program isn't signed (a certificate costs money every year), so Windows may say "Windows protected your PC" the first time. Click **More info**, then **Run anyway**. If you'd rather not, install the plugins from their zips as the main [README](../README.md) describes.

## Adding a plugin to the store

1. Add an entry to `catalog.json`:

| Name | What it is |
|---|---|
| `id` | the plugin's folder in `plugins/` |
| `name`, `what` | what the store shows |
| `folder` | the `.sdPlugin` folder |
| `zip` | the name of its zips in `releases/`, up to the version |
| `needsFolder`, `needsName` | only if another plugin has to be there first |
| `versionFile`, `installedFile` | only if the version is not in `manifest.json`: the file with `Version`, and a file that is there when it is installed |

2. Add its picture, 144 x 144, as `icons/<id>.png`.
3. The zip needs an `install.bat` and an `uninstall.bat` that run a `.ps1` with `-PluginsDir` and `-NoRestart`, like the other plugins.
4. Run the tests (below). They install and remove every plugin in the list.

New versions of a plugin need nothing here: the store reads its `latest.json`.

## Changing the program

It is C# in `source/`, built with the compiler that comes with Windows:

```
powershell -ExecutionPolicy Bypass -File source\build.ps1         # makes AjazzPluginStore.exe
powershell -ExecutionPolicy Bypass -File source\build.ps1 -Test   # half a minute, in a pretend plugins folder
```

For a new version, change `Version` in `source/Store.cs` and `storeVersion` in `catalog.json`, build, test and push. Older copies then offer the download.
