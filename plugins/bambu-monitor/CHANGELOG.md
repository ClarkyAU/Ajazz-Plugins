# Changelog

Newest first.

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
