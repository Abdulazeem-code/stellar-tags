import { createDatabase, getCursor } from './db.js';
import { createApi } from './api.js';
import { runPoll } from './poll.js';

const rpcUrl = process.env.SOROBAN_RPC_URL;
const contractId = process.env.TAG_REGISTRY_CONTRACT_ID;
const port = Number(process.env.PORT || 3001);
const dbPath = process.env.DB_PATH || './tag-registry.db';
const pollIntervalMs = Number(process.env.POLL_INTERVAL_MS || 5000);
const pageLimit = Number(process.env.PAGE_LIMIT || 200);
const retentionCount = Number(process.env.RETENTION_COUNT || 100000);

if (!rpcUrl || !contractId || contractId.includes('PLACEHOLDER')) {
  throw new Error('SOROBAN_RPC_URL and TAG_REGISTRY_CONTRACT_ID are required');
}

const db = createDatabase(dbPath);
const app = createApi(db);

async function poll() {
  try {
    await runPoll(db, {
      rpcUrl,
      contractId,
      pageLimit,
      retentionCount,
    });
  } catch (error) {
    console.error(`Indexer poll failed: ${error.message}`);
  }
}

poll();
const timer = setInterval(poll, pollIntervalMs);

const server = app.listen(port, () => {
  console.log(`Tag registry indexer listening on port ${port}`);
});

function shutdown() {
  clearInterval(timer);
  server.close(() => process.exit(0));
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
