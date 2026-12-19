import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDatabase, getCursor, setCursor } from '../src/db.js';
import { insertPage, pollOnce } from '../src/indexer.js';
import { createApi } from '../src/api.js';

function tempDb(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tag-indexer-'));
  const db = createDatabase(path.join(dir, 'test.db'));
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return db;
}

function event(type, name, owner, extras = {}) {
  return {
    id: extras.id || `${extras.ledger || 1}:${extras.tx || 0}:${extras.event || 0}`,
    ledger: extras.ledger || 1,
    txIndex: extras.tx || 0,
    eventIndex: extras.event || 0,
    topic: [{ symbol: type }, name ? { string: name } : undefined].filter(Boolean),
    data: {
      owner: owner ? { address: owner } : undefined,
      from: extras.from ? { address: extras.from } : undefined,
      expires_at: extras.expiresAt ? { u64: extras.expiresAt } : undefined,
    },
  };
}

test('indexes each event type in ledger order and ignores duplicates', (t) => {
  const db = tempDb(t);
  const rows = [
    event('register', 'alice*example.com', 'GAAA', { ledger: 10, event: 0 }),
    event('transfer', 'alice*example.com', 'GBBB', { from: 'GAAA', ledger: 11, event: 0 }),
    event('renew', 'alice*example.com', 'GBBB', { expiresAt: 200, ledger: 12, event: 0 }),
    event('release', 'alice*example.com', 'GBBB', { ledger: 13, event: 0 }),
  ];
  insertPage(db, rows, 100);
  insertPage(db, [rows[0]], 100);

  const stored = db.prepare(
    'SELECT event_type, ledger_sequence FROM events ORDER BY ledger_sequence',
  ).all();
  assert.deepEqual(
    stored.map((row) => [row.event_type, row.ledger_sequence]),
    [
      ['register', 10],
      ['transfer', 11],
      ['renew', 12],
      ['release', 13],
    ],
  );
});

test('resume cursor is persisted and reused', (t) => {
  const db = tempDb(t);
  assert.equal(getCursor(db), null);
  setCursor(db, '12345');
  assert.equal(getCursor(db), '12345');
});

test('polling accepts recorded RPC response and advances cursor', async (t) => {
  const recorded = {
    result: {
      cursor: '456',
      events: [event('register', 'bob*example.com', 'GBBB', { ledger: 20 })],
    },
  };
  const fetchImpl = async () => new Response(JSON.stringify(recorded), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

  const page = await pollOnce({
    rpcUrl: 'https://rpc.example',
    contractId: 'C123',
    cursor: '100',
    pageLimit: 200,
    fetchImpl,
  });
  assert.equal(page.cursor, '456');
  assert.equal(page.events.length, 1);
});

test('read API returns tag history and owner history', async (t) => {
  const db = tempDb(t);
  insertPage(db, [
    event('register', 'carol*example.com', 'GCCC', { ledger: 30 }),
    event('transfer', 'carol*example.com', 'GDDD', {
      from: 'GCCC',
      ledger: 31,
    }),
  ], 100);
  const app = createApi(db);
  const server = app.listen(0);
  t.after(() => server.close());
  const port = server.address().port;

  const tagResponse = await fetch(`http://127.0.0.1:${port}/tags/carol*example.com`);
  assert.equal(tagResponse.status, 200);
  const tagJson = await tagResponse.json();
  assert.equal(tagJson.owner, 'GDDD');
  assert.equal(tagJson.history.length, 2);

  const ownerResponse = await fetch(`http://127.0.0.1:${port}/owners/GCCC`);
  assert.equal(ownerResponse.status, 200);
  const ownerJson = await ownerResponse.json();
  assert.equal(ownerJson.history.length, 2);
});

test('retention limit removes oldest events', (t) => {
  const db = tempDb(t);
  insertPage(db, [
    event('register', 'old*example.com', 'GOLD', { ledger: 1 }),
    event('register', 'new*example.com', 'GNEW', { ledger: 2 }),
  ], 1);
  const count = db.prepare('SELECT COUNT(*) AS count FROM events').get().count;
  assert.equal(count, 1);
  const name = db.prepare('SELECT tag_name FROM events').get().tag_name;
  assert.equal(name, 'new*example.com');
});
