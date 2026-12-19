import { createDatabase, getCursor, setCursor } from './db.js';
import { insertPage, pollOnce } from './indexer.js';

export async function runPoll(db, options) {
  const cursor = getCursor(db);
  const page = await pollOnce({
    rpcUrl: options.rpcUrl,
    contractId: options.contractId,
    cursor,
    pageLimit: options.pageLimit,
  });
  insertPage(db, page.events, options.retentionCount);
  if (page.cursor) setCursor(db, String(page.cursor));
  return page;
}
