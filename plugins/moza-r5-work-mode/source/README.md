# Moza Base (com.clarkyau.mozabase)
Ajazz Stream Dock plugin for the Moza R5. One key shows Work/Standby and toggles it.
Pressing it closes Moza Pit House, sets the base over its USB serial port, and reopens Pit House.
`helper/moza.cs` does that; it is built into `plugin/moza.exe` with the C# compiler that is part of Windows.
Optionally follows the cockpit smart plug: plug on = Work + start Pit House, plug off = close Pit House + Standby.
The plug's address and local key are read (read-only) from the Smart Home plugin's devices.json; nothing there is changed.

Mode byte (verified on a real R5): 0 = Work, 1 = Standby. Frames: see helper/moza.cs.
Scripts: `npm run build` (dist/), `npm test` (needs Node 20; set NODE20=path to node),
`npm run release` (build, both zips into ../releases, and ../latest.json: pushing them to main publishes the update). Tests run the built plugin with a pretend Ajazz host and Tuya plug, and the
real serial code with a pretend base (`tools/MozaTest.cs`), and check every key image against the Ajazz quirks.
`updater/` (Update button, release script) is shared with other plugins: see `shared/updater/README.md` in the repo.
Log: plugin.log in the plugin folder.
