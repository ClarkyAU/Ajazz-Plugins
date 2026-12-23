"use strict";
var WebSocket2 = require("ws");
var { EventEmitter } = require("events");
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("-") && i + 1 < argv.length) {
      out[a.replace(/^-+/, "")] = argv[i + 1];
      i++;
    }
  }
  out.port = out.port || argv[3];
  out.pluginUUID = out.pluginUUID || argv[5];
  out.registerEvent = out.registerEvent || argv[7];
  return out;
}
var StreamDock = class extends EventEmitter {
  constructor(argv, log) {
    super();
    this.log = log;
    this.args = parseArgs(argv);
    this.uuid = this.args.pluginUUID;
  }
  connect() {
    const ws = new WebSocket2(`ws://127.0.0.1:${this.args.port}`);
    this.ws = ws;
    ws.on("open", () => {
      ws.send(JSON.stringify({ event: this.args.registerEvent, uuid: this.uuid }));
      this.emit("connected");
    });
    ws.on("close", () => {
      this.log.info("host connection closed, exiting");
      process.exit(0);
    });
    ws.on("error", (e) => this.log.error("host socket error", e.message));
    ws.on("message", (buf) => {
      let msg;
      try {
        msg = JSON.parse(buf.toString());
      } catch {
        return;
      }
      if (msg.event) this.emit(msg.event, msg);
    });
  }
  send(obj) {
    if (this.ws?.readyState === WebSocket2.OPEN) this.ws.send(JSON.stringify(obj));
  }
  setImage(context, image) {
    this.send({ event: "setImage", context, payload: { image, target: 0 } });
  }
  setTitle(context, title) {
    this.send({ event: "setTitle", context, payload: { title, target: 0 } });
  }
  setSettings(context, payload) {
    this.send({ event: "setSettings", context, payload });
  }
  setGlobalSettings(payload) {
    this.send({ event: "setGlobalSettings", context: this.uuid, payload });
  }
  getGlobalSettings() {
    this.send({ event: "getGlobalSettings", context: this.uuid });
  }
  showOk(context) {
    this.send({ event: "showOk", context });
  }
  showAlert(context) {
    this.send({ event: "showAlert", context });
  }
  openUrl(url) {
    this.send({ event: "openUrl", payload: { url } });
  }
  sendToPropertyInspector(context, action, payload) {
    this.send({ event: "sendToPropertyInspector", context, action, payload });
  }
};
module.exports = { StreamDock };
