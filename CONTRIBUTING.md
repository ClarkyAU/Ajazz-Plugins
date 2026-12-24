# Working on the plugins

## Rules

- Only touch your own `plugins/<name>/` folder. The exception is `shared/updater/`: a change there is copied into every plugin that uses it (see [its README](shared/updater/README.md)).
- Never commit accounts, keys, tokens, saved settings or logs.
- Never change a zip that is on `main`. Release a new version instead.
- Start a new plugin from [templates/plugin-template](templates/plugin-template), and read [docs/plugin-lessons.md](docs/plugin-lessons.md) first.

## Releasing a version

1. Raise the version and add it to the plugin's `CHANGELOG.md`. The first line under it is what the Update button shows.
2. In the plugin's `source/` folder, run `npm run build`, `npm test` and `npm run release` (Media and TrueNAS: `npm run package`). It puts both zips in `releases/` and writes `latest.json`.
3. Update the version in the plugin's `README.md`, and the version and download link in the main [README](README.md).
4. A new plugin also needs an entry in the [store](store/README.md#adding-a-plugin-to-the-store).
5. Push to `main`. **This offers the update to every installed copy.** GitHub can take about 5 minutes to show it.

## Where things are

```
plugins/<name>/
  README.md        what it does, keys, settings, what is tested
  CHANGELOG.md     versions, newest first
  NOTES.md         decisions, lessons, known issues
  latest.json      the newest version; the Update button reads it
  releases/        a zip to install and a -source zip for each version
  source/          full source, tests, build scripts
store/             the Ajazz Plugin Store: the program, its plugin list and its source
shared/updater/    the Update button, installer and release script most plugins use
templates/         starting point for a new plugin
docs/              lessons that apply to all plugins, and how the Moza Standby command was found
```
