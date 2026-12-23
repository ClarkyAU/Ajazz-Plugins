# TrueNAS plugin (com.clarkyau.truenas) — decisions & findings

_Copy of the Project note `claude/truenas-plugin.md`, taken 2026-11-13. The Project note is the live one._

Status 2026-10-18: v1.2.0 installed and working on the user's deck (log: imported settings, connected, 14 keys on the "Truenas" page). User: "This is perfect".
Status 2026-12-22: v1.2.1 installed on the user's PC (log: connected to the real NAS, 14 keys, no warnings).
Workspace source: /home/claude/truenas (npm run build / npm test / npm run package).

## What it does
Live TrueNAS 25.04+ (Community Edition) stats on the AKP153E. Keys: Setup, System, Network, Storage pool, Alerts, App.
- Talks JSON-RPC 2.0 over wss://<host>/api/current: auth.login_with_api_key, core.subscribe reporting.realtime (collection_update events: cpu, memory, interfaces, zfs), system.info, pool.query, alert.list, app.query, app.start/app.stop.
- API key only over wss (TrueNAS revokes keys used over plain ws). "Allow self-signed certificate" on by default.
- Method names/fields taken from the TrueNAS middleware source (stable/fangtooth = 25.04, stable/goldeye = 25.10), not guessed.

## Decisions (from the user)
- One Setup key holds address + API key (global settings). No other key shows them. Press = open web UI / retry.
- Each key's panel shows only its own options: Network = Shows, Port, Speed units; System = Shows, °C/°F; Storage = Shows, Pool; Alerts = Shows; App = App.
- Every key has "Shows" (Automatic default) so the user picks what each key in a joined group shows. Network row Automatic = Download | Upload | graph (no port; user didn't want the port name).
- Neighbouring "graph" keys share one graph. 28 px gap between keys allowed for.
- App key: press = start; press twice within 3 s = stop ("Stop?"); hold 0.7 s = open its web page. Tile colour from the app icon.
- Big text (numbers ~52, labels 22, min 19) after the first build was too small on the real keys.

## Fixed along the way
- v1.0: System/Storage keys blank on hardware: "%" in the SVG data URL. Now drawn as shapes.
- v1.0: text 13-17 px unreadable on the keys.
- v1.2: ID renamed com.homelab.truenas -> com.clarkyau.truenas. Keys moved by text-replacing UUIDs in the page manifest (backup manifest.json.before-rename). Address + API key moved by a one-off helper in the old folder (tools/migrate-from-homelab/helper.js) writing import-settings.json; the new plugin imports and deletes it. Confirmed on hardware 2026-10-18. Old folder later removed.

- v1.2.1: "Stop?" and progress were stored per key, so an Automatic key could act on a different app after a re-sort. "Stop?" is now stored per key and app, progress per app.
- v1.2.1: only a real refusal counts as a bad key; timeouts and other login errors are retried.
- v1.2.1: app.start/app.stop are jobs. TrueNAS answers either with a job number (then follow core.get_jobs) or only when the job is done; both are handled.
- v1.2.1: pool.query sizes are raw. Usable space comes from the pool's top dataset (pool.dataset.query, used + available).
- v1.2.1: self-signed certificates went from on to off by default, for new setups only. A missing setting still means on, because older setups may never have saved it.

## Updates from GitHub (1.3.0)
- Owner asked for an update checker, the same as in the Media plugin (said in chat, 2026-12-24). `src/update.js`, `src/update.ps1` and the Version row in the panel are Media's with this plugin's names: fix bugs in both.
- **Pushing `latest.json` to main publishes the version** to every installed copy. Order: raise the version in `package.json` and `assets/manifest.json`, add the CHANGELOG section (its first bullet becomes the note in the panel), `npm run package`, commit, push.
- Never change a zip that has been pushed: installed copies compare its sha256. Raise the version instead.
- The sha256 catches damage, not a hacked GitHub account: keep two-factor sign-in on.
- `update.ps1` runs from a temp folder whose path must not contain the plugin ID, because installers up to 1.3.0 stop every process with that ID on their command line.
- The Version row is on every key's panel, not only the Setup key's: the owner has no Setup key on the deck.

## Running lean (1.4.0)
- Owner wants it as lean as possible (2026-12-24). Measured with the owner's 14-key page on a fake NAS: picture data 1,701 -> 339 KB a minute, pictures 360 -> 297 a minute, NAS requests 28 -> 6 a minute (0 with no TrueNAS page showing). The plugin's own CPU was already about 0.2% of a core; the change there is too small to measure reliably. Memory (~46 MB) is nearly all Node itself.
- `render.js`: groups are still drawn in group coordinates, but `forKey()` limits a drawing to one key. Anything new in a group must check `sees(x, y, w, h)`, with a box at least as big as what it draws. Checked by comparing 467 random keys pixel by pixel with 1.3.0.
- `nas.wants(kind)` says if a key shows storage, alerts or app; `nas.need(kind)` fetches at once when a key appears.
- With few polls the link can be quiet while healthy, so `checkAlive` sends `core.ping` after 10 s of silence. Only 30 s without any answer counts as dead.
- Not done, on purpose: live stats every 4 s (feels slower), disconnecting while no key shows (graphs would start empty).

## Known gaps / needs hardware
- A real update through the button is not confirmed yet.
- v1.2.1: starting and stopping apps, and login with a username, are only tested against the fake TrueNAS.
- With self-signed certificates allowed, a device posing as the NAS could still get the API key (the certificate is not remembered).
- App icon pictures (PNG inside SVG) not explicitly confirmed on the keys.
- Key images are SVG data URLs (made before the PNG-via-resvg rule); works on hardware but differs from the template.
- Only tested against a fake TrueNAS and the user's NAS; other versions (25.10+) only checked against the source.
