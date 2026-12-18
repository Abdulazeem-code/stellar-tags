import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { validateDomain } from '../src/validate.js';

function startServer(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  return new Promise((resolve) => {
    server.once('listening', () => {
      resolve(`127.0.0.1:${server.address().port}`);
    });
  });
}

const validToml = `
FEDERATION_SERVER = "https://example.com/federation"
SIGNING_KEY = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"
WEB_AUTH_ENDPOINT = "https://example.com/auth"
NETWORK_PASSPHRASE = "Test SDF Network ; September 2015"
`;

test('accepts a valid TOML document and reachable HTTPS federation', async (t) => {
  const domain = await startServer(t, (req, res) => {
    res.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': 'application/toml',
    });
    res.end(validToml);
  });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (url.includes('/.well-known/stellar.toml')) {
      return originalFetch(`http://${domain}/.well-known/stellar.toml`);
    }
    return new Response(null, { status: 200 });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const result = await validateDomain(domain);
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
});

test('rejects missing CORS', async (t) => {
  const domain = await startServer(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(validToml);
  });
  const fetchImpl = async (url) => {
    if (url.includes('/.well-known/stellar.toml')) {
      return globalThis.fetch(`http://${domain}/.well-known/stellar.toml`);
    }
    return new Response(null, { status: 200 });
  };
  const result = await validateDomain(domain, { fetch: fetchImpl });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes('CORS')));
});

test('rejects invalid TOML', async (t) => {
  const domain = await startServer(t, (_req, res) => {
    res.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': 'text/plain',
    });
    res.end('FEDERATION_SERVER = [');
  });
  const fetchImpl = async (url) => globalThis.fetch(`http://${url.split('/')[2]}/.well-known/stellar.toml`);
  const result = await validateDomain(domain, { fetch: fetchImpl });
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes('Invalid TOML'));
});

test('rejects bad URLs', async (t) => {
  const document = `
FEDERATION_SERVER = "http://example.com/federation"
SIGNING_KEY = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"
WEB_AUTH_ENDPOINT = "ftp://example.com/auth"
NETWORK_PASSPHRASE = "Test SDF Network ; September 2015"
`;
  const domain = await startServer(t, (_req, res) => {
    res.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': 'application/toml',
    });
    res.end(document);
  });
  const fetchImpl = async () => globalThis.fetch(`http://${domain}/.well-known/stellar.toml`);
  const federationFetch = async () => {
    throw new Error('connection refused');
  };
  const result = await validateDomain(domain, {
    fetch: fetchImpl,
    federationFetch,
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes('FEDERATION_SERVER')));
  assert.ok(result.errors.some((error) => error.includes('WEB_AUTH_ENDPOINT')));
});

test('reports unreachable federation', async (t) => {
  const document = `
FEDERATION_SERVER = "https://127.0.0.1:1/federation"
SIGNING_KEY = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"
WEB_AUTH_ENDPOINT = "https://example.com/auth"
NETWORK_PASSPHRASE = "Test SDF Network ; September 2015"
`;
  const domain = await startServer(t, (_req, res) => {
    res.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': 'application/toml',
    });
    res.end(document);
  });
  const fetchImpl = async () => globalThis.fetch(`http://${domain}/.well-known/stellar.toml`);
  const federationFetch = async () => {
    throw new Error('connection refused');
  };
  const result = await validateDomain(domain, {
    fetch: fetchImpl,
    federationFetch,
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes('FEDERATION_SERVER is unreachable')));
});
