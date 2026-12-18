import express from 'express';

export function createApi(db) {
  const app = express();
  app.disable('x-powered-by');

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.get('/tags/:name', (req, res) => {
    const name = String(req.params.name);
    const history = db.prepare(`
      SELECT event_id, ledger_sequence, transaction_index, event_index,
             event_type, tag_name, owner, previous_owner, expires_at, payload, created_at
      FROM events
      WHERE tag_name = ?
      ORDER BY ledger_sequence, transaction_index, event_index
    `).all(name);

    if (history.length === 0) return res.status(404).json({ error: 'Tag not found' });
    const latest = history.at(-1);
    const owner = latest.event_type === 'release' ? null : latest.owner;
    res.json({
      name,
      owner,
      history,
    });
  });

  app.get('/owners/:address', (req, res) => {
    const address = String(req.params.address);
    const history = db.prepare(`
      SELECT event_id, ledger_sequence, transaction_index, event_index,
             event_type, tag_name, owner, previous_owner, expires_at, payload, created_at
      FROM events
      WHERE owner = ? OR previous_owner = ?
      ORDER BY ledger_sequence, transaction_index, event_index
    `).all(address, address);
    res.json({ address, history });
  });

  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  return app;
}
