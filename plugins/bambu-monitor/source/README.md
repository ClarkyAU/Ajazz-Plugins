# Bambu Monitor source

```
npm install
npm run build    # dist/
npm test         # about 45 seconds, on whichever Node runs it (the Ajazz software has 20.8.1)
npm run release  # build, then both zips in ../releases and ../latest.json (pushing them to main publishes the update)
```

```
src/index.js          connection to the Ajazz software, presses, alerts, settings panel
src/session.js        the Bambu account: sign-in, list of printers, their reports, commands
src/cloud.js          Bambu's cloud over HTTPS
src/mqtt.js           Bambu's printer feed (MQTT 3.1.1, only what is needed)
src/printer-state.js  what is known about a printer
src/errors.js         Bambu's error texts (src/assets/hms_en.json.gz)
src/render.js         key designs (SVG), svg.js: their building blocks
src/layout.js         where keys are, and which ones join
src/schema.js         the settings of every kind of key; the panel makes its form from the same file
src/pages.js          "Go to a page"
pi/                   settings panel
tools/build.js        builds dist/, with the manifest
updater/              Update button and release script (shared: see shared/updater/README.md in the repo)
```

- To release a version, change `version` in `package.json` and add it to `../CHANGELOG.md`. The manifest, zip names and the name sent to Bambu follow it.
- The tests run the built plugin with a pretend Ajazz software, Bambu cloud and printers (`tools/fake.js`). The printer feed goes through aedes, a separate MQTT server. One test alone: `node tools/test.js "alerts flash"`.
