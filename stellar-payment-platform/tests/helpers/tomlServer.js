'use strict';

const { EventEmitter } = require('events');
const { Readable } = require('stream');

/**
 * In-memory stand-in for `https.get` serving stellar.toml files by hostname.
 * Routes: { status, body, location } or { hang: true } to simulate a timeout.
 */
function createTomlServer() {
  const routes = new Map();

  const get = jest.fn((url, _options, onResponse) => {
    const req = new EventEmitter();
    req.destroy = (err) => req.emit('error', err);
    const route = routes.get(new URL(url).hostname);

    setImmediate(() => {
      if (!route) return req.emit('error', new Error('ENOTFOUND'));
      if (route.hang) return req.emit('error', new Error('The operation was aborted'));
      const res = Readable.from(route.body === undefined ? [] : [Buffer.from(route.body)]);
      res.statusCode = route.status ?? 200;
      res.headers = route.location ? { location: route.location } : {};
      return onResponse(res);
    });
    return req;
  });

  return {
    get,
    serve: (hostname, route) => routes.set(hostname, route),
    serveToml: (hostname, signingKey) =>
      routes.set(hostname, {
        body: signingKey ? `SIGNING_KEY="${signingKey}"\n` : 'VERSION="2.0.0"\n',
      }),
    reset: () => {
      routes.clear();
      get.mockClear();
    },
  };
}

module.exports = { createTomlServer };
