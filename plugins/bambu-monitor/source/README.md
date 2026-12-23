# Bambu Monitor source

```
npm install
npm run build    # dist/ (plugin and installer) and both zips in out/
npm test         # about 30 seconds, on whichever Node runs it (the Ajazz software has 20.8.1)
```

- `src/` is the plugin, bundled into one `plugin/index.js` with esbuild. `plugin-template/` holds the manifest, settings panel (`pi/`) and icons. `installer/` holds the install and uninstall scripts.
- To release a version, change `version` in `package.json`. The manifest, zip names and the name sent to Bambu follow it.
- The tests run the built plugin against a fake Ajazz host, a fake Bambu cloud and a fake printer. Run one alone with `node tools/scenario.js wake`.
- `src/` was recovered from the built plugin (see `../NOTES.md`), so most of the original comments are missing.
