import { normalizeEvent } from './parser.js';

export function eventPageFromRpc(response) {
  if (!response || typeof response !== 'object') return [];
  if (Array.isArray(response.events)) return response.events;
  if (Array.isArray(response.result?.events)) return response.result.events;
  return [];
}

export function insertPage(db, events, retentionCount) {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO events(
      event_id, ledger_sequence, transaction_index, event_index,
      event_type, tag_name, owner, previous_owner, expires_at, payload, created_at
    ) VALUES (
      @eventId, @ledgerSequence, @transactionIndex, @eventIndex,
      @eventType, @tagName, @owner, @previousOwner, @expiresAt, @payload, @createdAt
    )
  `);

  const insertMany = db.transaction((rows) => {
    let inserted = 0;
    for (const event of rows) {
      const normalized = normalizeEvent(event);
      if (!normalized) continue;
      const result = insert.run({
        ...normalized,
        createdAt: new Date().toISOString(),
      });
      inserted += result.changes;
    }
  });

  insertMany(events);

  if (retentionCount > 0) {
    db.prepare(`
      DELETE FROM events
      WHERE event_id IN (
        SELECT event_id FROM events
        ORDER BY ledger_sequence DESC, transaction_index DESC, event_index DESC
        LIMIT -1 OFFSET ?
      )
    `).run(retentionCount);
  }
}

export async function pollOnce({
  rpcUrl,
  contractId,
  cursor,
  pageLimit,
  fetchImpl = globalThis.fetch,
}) {
  const params = {
    startLedger: cursor ? Number(cursor) : Number(process.env.START_LEDGER || 0),
    filters: [{
      type: 'contract',
      contractIds: [contractId],
    }],
    pagination: { limit: pageLimit },
  };

  const response = await fetchImpl(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'getEvents',
      params,
    }),
  });
  if (!response.ok) {
    throw new Error(`Soroban RPC returned HTTP ${response.status}`);
  }
  const json = await response.json();
  if (json.error) throw new Error(json.error.message || 'Soroban RPC error');

  const result = json.result ?? json;
  return {
    events: eventPageFromRpc(result),
    cursor: result.cursor ??
      result.latestLedger ??
      result.latestLedgerSequence ??
      null,
  };
}
