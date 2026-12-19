import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { testFederationServer } from '../src/tester.js';

const KNOWN_ID = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const KNOWN_NAME = 'alice*example.com';

function startServer(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  return new Promise((resolve) => {
    server.once('listening', () => {
      resolve(`http://127.0.0.1:${server.address().port}/federation`);
    });
  });
}

test('passes a compliant federation fixture', async (t) => {
  const url = await startServer(t, (req, res) => {
    const requestUrl = new URL(req.url, 'http://localhost');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json');
    if (requestUrl.searchParams.get('type') === 'unsupported') {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'unsupported type' }));
    } else if (requestUrl.searchParams.get('q')?.startsWith('unknown-')) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'not found' }));
    } else if (requestUrl.searchParams.get('type') === 'name') {
      res.writeHead(200);
      res.end(JSON.stringify({
        account_id: KNOWN_ID,
        stellar_address: KNOWN_NAME,
      }));
    } else if (requestUrl.searchParams.get('type') === 'id') {
      res.writeHead(200);
      res.end(JSON.stringify({
        account_id: KNOWN_ID,
        stellar_address: KNOWN_NAME,
        memo_type: 'text',
        memo: '123',
      }));
    } else {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'missing type' }));
    }
  });

  const result = await testFederationServer(url, {
    name: KNOWN_NAME,
    id: KNOWN_ID,
  });
  assert.equal(result.ok, true);
  assert.equal(result.checks.length, 5);
});

test('reports missing CORS', async (t) => {
  const url = await startServer(t, (_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.writeHead(200);
    res.end(JSON.stringify({ account_id: KNOWN_ID, stellar_address: KNOWN_NAME }));
  });

  const result = await testFederationServer(url, {
    name: KNOWN_NAME,
    id: KNOWN_ID,
  });
  const cors = result.checks.find((check) => check.name === 'CORS header');
  assert.equal(cors.ok, false);
});

test('reports invalid response fields', async (t) => {
  const url = await startServer(t, (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json');
    res.writeHead(200);
    res.end(JSON.stringify({ account_id: 'not-a-key', stellar_address: 'alice' }));
  });

  const result = await testFederationServer(url, {
    name: KNOWN_NAME,
    id: KNOWN_ID,
  });
  assert.equal(result.ok, false);
  assert.ok(result.checks.find((check) => check.name === 'type=name').detail);
  assert.ok(result.checks.find((check) => check.name === 'type=id').detail);
});

test('reports broken unknown-name and unsupported-type behavior', async (t) => {
  const url = await startServer(t, (req, res) => {
    const requestUrl = new URL(req.url, 'http://localhost');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json');
    res.writeHead(200);
    if (requestUrl.searchParams.get('q')?.startsWith('unknown-')) {
      res.end(JSON.stringify({ account_id: KNOWN_ID, stellar_address: KNOWN_NAME }));
    } else if (requestUrl.searchParams.get('type') === 'unsupported') {
      res.end(JSON.stringify({ account_id: KNOWN_ID, stellar_address: KNOWN_NAME }));
    } else {
      res.end(JSON.stringify({ account_id: KNOWN_ID, stellar_address: KNOWN_NAME }));
    }
  });

  const result = await testFederationServer(url, {
    name: KNOWN_NAME,
    id: KNOWN_ID,
  });
  assert.equal(result.checks.find((check) => check.name === 'unknown name returns 404').ok, false);
  assert.equal(result.checks.find((check) => check.name === 'unsupported type returns error').ok, false);
});

test('reports unpaired memo fields', async (t) => {
  const url = await startServer(t, (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json');
    res.writeHead(200);
    res.end(JSON.stringify({
      account_id: KNOWN_ID,
      stellar_address: KNOWN_NAME,
      memo: '123',
    }));
  });

  const result = await testFederationServer(url, {
    name: KNOWN_NAME,
    id: KNOWN_ID,
  });
  assert.equal(result.ok, false);
  assert.ok(result.checks.find((check) => check.name === 'type=name').detail ||
    result.checks.find((check) => check.name === 'type=id').detail);
});
