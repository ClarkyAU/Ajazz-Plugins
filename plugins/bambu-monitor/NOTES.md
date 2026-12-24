# Bambu Monitor (com.clarkyau.bambumonitor): decisions and findings

## Where this source comes from
- The original 2.x source was not in this repo or on the PC. `source/src` was recovered from the installed 2.1.4 bundle, which still had its file boundaries, with the 2.1.5 fixes added.
- Rebuilding the recovered 2.1.5 gave the same code as the fixed plugin, ignoring comments. If the original turns up, only its comments are worth merging.

## Findings
- [HW] Bambu's API answers 403 (Cloudflare) when the request claims to be `bambu_network_agent` / OrcaSlicer, and works with the plugin's own User-Agent. Started 10 Nov 2026. Don't pose as Bambu's software again.
- [HW] `gcode_state` stays FAILED until the next print, even after the error is cleared on the printer. `print_error` goes back to 0, so that decides whether a failure still counts. 50348044 = print cancelled.
- [HW] The cleared `print_error` was not announced; it only showed up in a full status (`pushall`).
- mqtt.js does not reconnect after a refused connection unless `reconnectOnConnackError` is on.
- Only HTTP 400, 401 and 403 from the token refresh mean the sign-in is really gone. Everything else is retried.

## Decisions
- No Windows notifications: everything stays on the deck.
- A chosen printer is never swapped for another one.

## Known issues
- Everything goes through Bambu's cloud, so a cloud block stops the plugin. A direct connection on the home network would avoid that; not built.
- An empty AMS slot is recognised when it is reported with only its id, or with an empty type. Other firmware may report it differently.

## Updates from GitHub (2.2.0)
- Owner asked for the same Update button as Now Playing and TrueNAS in every plugin (2026-12-24). The code is shared by seven plugins: change it in `shared/updater/` and run `node shared/updater/sync.js`. Never edit the copies in `source/updater/`. This plugin's own part is `source/updater/plugin.json`.
- Installed copies read `latest.json` from the main branch, so merging a new one is what publishes it. `npm run release` writes it together with both zips.
