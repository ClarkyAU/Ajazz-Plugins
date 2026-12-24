# Bambu Monitor source

```
npm install
npm run build    # dist/
npm test         # about 45 seconds, on whichever Node runs it (the Ajazz software has 20.8.1)
npm run release  # build, then both zips in ../releases and ../latest.json (merging it publishes the update)
```

- `src/` is the plugin, bundled into one `plugin/index.js` with esbuild. `plugin-template/` holds the manifest, settings panel (`pi/`) and icons. `updater/` holds the Update button, the installer and the release script; it is shared, see `shared/updater/README.md` in the repo.
- To release a version, change `version` in `package.json`. Add it to `../CHANGELOG.md` too. The manifest, zip names and the name sent to Bambu follow it.
- The tests run the built plugin against a fake Ajazz host, a fake Bambu cloud and a fake printer. Run one alone with `node tools/scenario.js wake`.
- `src/` was recovered from the built plugin (see `../NOTES.md`), so most of the original comments are missing.
