'use strict';
// Shared updater: edit it in shared/updater and run `node shared/updater/sync.js`.
//
// Finding a server's address with Node's usual dns.lookup starts four helper threads that stay for
// good and reserve 32 MB. dns.Resolver needs none. dns.lookup is still there for names it can't find
// (the hosts file, some company networks).
const dns = require('dns');

// For the `lookup` option of http, https, net and tls.
function lookup(host, options, done) {
  const resolver = new dns.Resolver({ timeout: 3000, tries: 1 }); // a new one knows the network of now
  resolver.resolve4(host, (err, list) => {
    if (err || !list.length) return dns.lookup(host, options, done);
    if (options.all) done(null, list.map((address) => ({ address, family: 4 })));
    else done(null, list[0], 4);
  });
}

// GET url. Resolves to { status, body }; rejects when there is no complete answer.
function get(url, { limit, timeout, headers }) {
  return new Promise((resolve, reject) => {
    const req = require(url.startsWith('https:') ? 'https' : 'http').get(url, { lookup, headers, agent: false }, (res) => {
      const parts = [];
      let size = 0;
      res.on('data', (part) => {
        size += part.length;
        if (size > limit) return req.destroy(new Error('the download is larger than expected'));
        parts.push(part);
      });
      res.on('error', reject);
      res.on('close', () => (res.complete ? resolve({ status: res.statusCode, body: Buffer.concat(parts) }) : reject(new Error('the connection was cut off'))));
    });
    const timer = setTimeout(() => req.destroy(new Error('timeout')), timeout);
    req.on('error', reject);
    req.on('close', () => clearTimeout(timer));
  });
}

module.exports = { lookup, get };
