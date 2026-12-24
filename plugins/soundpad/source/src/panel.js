// Adds the patch's Version row, with the Update button, to the store plugin's settings panels.
// The installer puts this script (and update-row.js) at the end of each panel. Everything else on
// the panel is the store plugin's own and works as before.
(function () {
  'use strict';
  var connect = window.connectElgatoStreamDeckSocket;
  if (!connect || !window.UpdateRow) return;
  var box = document.createElement('div');
  box.style.cssText = 'padding:0 12px 12px;color:#d8d8d8;font:12px/1.4 "Segoe UI",Arial,sans-serif';
  document.body.appendChild(box);

  window.connectElgatoStreamDeckSocket = function () {
    var result = connect.apply(this, arguments);
    var ws = $websocket, storePanel = ws.onmessage; // $websocket: made by the store plugin's action.js
    var row = window.UpdateRow(box, 'Soundpad patch', function (payload) { ws.sendToPlugin(payload); });
    ws.addEventListener('open', function () { ws.sendToPlugin({ type: 'hello' }); });
    ws.onmessage = function (e) {
      var m = JSON.parse(e.data);
      if (m.event === 'sendToPropertyInspector' && m.payload && m.payload.type === 'patchState') row.show(m.payload.update);
      else storePanel.call(ws, e);
    };
    return result;
  };
})();
