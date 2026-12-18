import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export function createDatabase(dbPath) {
  const absolute = path.resolve(dbPath);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  const db = new Database(absolute);
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS cursor (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS events (
      event_id TEXT PRIMARY KEY,
      ledger_sequence INTEGER NOT NULL,
      transaction_index INTEGER NOT NULL,
      event_index INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      tag_name TEXT,
      owner TEXT,
      previous_owner TEXT,
      expires_at INTEGER,
      payload TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS events_name_idx ON events(tag_name, ledger_sequence);
    CREATE INDEX IF NOT EXISTS events_owner_idx ON events(owner, ledger_sequence);
  `);
  return db;
}

export function getCursor(db, key = 'events') {
  const row = db.prepare('SELECT value FROM cursor WHERE key = ?').get(key);
  return row ? row.value : null;
}

export function setCursor(db, value, key = 'events') {
  db.prepare(
    'INSERT INTO cursor(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}
