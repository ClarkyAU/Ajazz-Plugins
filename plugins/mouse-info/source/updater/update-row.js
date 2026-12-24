// Shared updater: edit it in shared/updater and run `node shared/updater/sync.js`.
//
// The Version row at the bottom of a settings panel. The plugin (update.js) does
// the checking, downloading and installing; this only shows its state.
//   var row = UpdateRow(document.getElementById('updateRow'), 'Mouse Info', toPlugin);
//   row.show(state.update);   // updater.view(), each time the plugin sends its state
// The button calls toPlugin({ type: 'checkUpdate' }) or toPlugin({ type: 'installUpdate' }).
window.UpdateRow = function (box, name, toPlugin) {
  'use strict';
  var css = document.createElement('style');
  css.textContent = '.upd-title{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;opacity:.65;margin:14px 0 8px}' +
    '.upd-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px}' +
    '.upd-name{opacity:.65;margin-right:4px}' +
    '.upd-row button{font:inherit;color:inherit;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.2);border-radius:5px;padding:4px 10px;cursor:pointer}' +
    '.upd-row button:hover,.upd-row button:focus-visible{border-color:rgba(255,255,255,.5)}' +
    '.upd-row button:disabled{opacity:.6;cursor:default}' +
    '.upd-hint{font-size:12px;opacity:.75;margin:4px 0 8px}.upd-hint:empty{display:none}';
  document.head.appendChild(css);
  function add(parent, tag, cls, text) {
    var el = document.createElement(tag);
    el.className = cls;
    el.textContent = text || '';
    parent.appendChild(el);
    return el;
  }
  add(box, 'div', 'upd-title', 'Version');
  var row = add(box, 'div', 'upd-row');
  add(row, 'span', 'upd-name', name);
  var version = add(row, 'span', 'upd-version');
  var button = add(row, 'button', 'upd-button', 'Check for updates');
  var hint = add(box, 'div', 'upd-hint');
  hint.setAttribute('role', 'status');
  button.type = 'button';
  button.disabled = true;
  var u = {};
  button.addEventListener('click', function () {
    button.disabled = true;
    toPlugin({ type: u.available ? 'installUpdate' : 'checkUpdate' });
  });
  return {
    show: function (state) {
      u = state || {};
      var busy = { checking: 'Checking\u2026', downloading: 'Downloading\u2026', installing: 'Installing\u2026' }[u.status];
      version.textContent = (u.current || '') + (busy || u.available || u.error || !u.checked ? '' : ' (up to date)');
      button.textContent = busy || (u.available ? 'Update to ' + u.available : 'Check for updates');
      button.disabled = !!busy || !u.current;
      hint.textContent = u.status === 'installing' ? 'The Ajazz software closes and opens again by itself.'
        : u.error ? 'That did not work: ' + u.error + '.'
        : u.lastFailure ? 'The last update failed, so the old version was kept: ' + u.lastFailure
        : u.available ? (u.notes ? u.notes + ' ' : '') + 'Updating closes the Ajazz software and opens it again. Your keys and settings are kept.' : '';
    }
  };
};
