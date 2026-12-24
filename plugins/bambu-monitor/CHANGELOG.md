# Changelog

Newest first.

## 2.3.1 - 2026-12-25

- The Update button looks for the newest version at the moment you press it. It used to install the one found by the last daily check, which could be an older one.

## 2.3.0 - 2026-12-24

- Much lighter: every key only gets its own part of a joined picture and is only sent when it looks different, and the plugin needs far less memory.
- A temperature graph across the deck sent the whole graph to every key each time. It now sends about a sixteenth of that.
- Bambu's list of error texts is only opened when the printer reports an error, and only the texts that are needed are read from it.
- The connection to Bambu's printer feed is made by a small piece of our own code instead of a large package.
- Fixed: when something was wrong, keys only showed the first words ("No" instead of "No connection", "Printer not" instead of "Printer not found").
- Fixed: a progress bar over several keys in one column showed two texts on top of each other.
- Fixed: a slot of an AMS HT was called "HT11" in one place and "HT1" in another.
- Fixed: the line of a graph could run on into the key next to it.
- Fixed: on printers with two nozzles, a change of the second external spool could be shown on the first.
- Fixed: choosing the region in the Setup key's settings could jump back to Global while you were typing.
- Keys from version 1 are saved in the new form once, no longer every time their page opens.
- Switching pages no longer asks the printer for a full status when the next page shows the same printer.
- The log no longer holds reports, slots, or parts of the printer's serial number.
- Removed: `install.bat`, `uninstall.bat` and the PowerShell scripts for them. The Ajazz Plugin Store and the Update button install the plugin.

## 2.2.0 - 2026-12-24

- New **Update** button in the settings of every key: it checks GitHub for a new version and installs it, and puts the old version back if anything goes wrong.
- The installer puts the new version in place whole: if a file is in use, the old version stays as it was. Saved files with very long paths are kept too.
- Updating keeps the `images` folder of older versions: keys added back then still use a picture from it.

## 2.1.6 - 2026-12-23

- A failed or cancelled print no longer shows "Failed" after you clear the error on the printer.
- While a failure is showing, the plugin asks the printer for a full status about once a minute, because printers don't always announce that an error was cleared.

## 2.1.5 - 2026-12-21

- Connects again: the plugin now gives its own name instead of posing as Bambu's software, which Cloudflare had started to block.
- A key whose printer is no longer on the account shows "Printer not found" instead of switching to another printer. Stop could have reached the wrong one.
- Keeps retrying when the network or Bambu is unreachable, and reconnects after renewing the sign-in.
- A Bambu outage no longer signs you out.
- Waking the PC no longer leaves extra connections open.
- A printer that goes offline mid-print shows "Offline".
- Silenced alerts stay silent when the print changes state; new ones still flash.
- An AMS slot reported with only its number shows as empty.
- Far fewer repeated lines in the log.

## 2.1.4 and earlier

Not recorded here. 2.0 replaced the version 1 actions; old keys keep working.
