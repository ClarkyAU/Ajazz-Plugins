# Soundpad Keys: source

## Build and test (Windows, Node 20)
```
npm install
npm run build                # build/com.clarkyau.soundpad.sdPlugin
npm test                     # build, then the plugin and the Update button
npm run release              # build, then both zips in ../releases and ../latest.json (pushing them to main publishes the update)
```
Set `NODE20` to a Node 20.8.1 `node.exe` to test on the version that the Ajazz software has.

The tests use a pretend deck, a pretend Soundpad (`test/fake-soundpad.js`) and a pretend plugins folder. They never talk to a real Soundpad and never close the Ajazz software. `node test/run-tests.js Holding` runs only the tests with that word in their name.

## Files
- `src/index.js`: the connection to the Ajazz software, the keys and the settings panel. `src/soundpad.js`: talking to Soundpad and finding a sound. `src/move.js`: moving keys from the old plugin.
- `helper/Move.cs`: move.exe, which changes the pages while the software is closed. Built with the C# compiler that is part of Windows, so it is C# 5.
- `pi/`: the settings panel. `tools/`: the build and the pictures.
- `updater/`: the Update button and the release script, shared with the other plugins (see `shared/updater/README.md` in the repo).
