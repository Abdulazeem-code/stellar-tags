import test from "node:test";
import assert from "node:assert/strict";
import { createPaymentUri, resolveDestination } from "../dist/src/server.js";

test("mocked tag federation resolves an address", async () => {
  const mockFetch = (async () => new Response(JSON.stringify({ account_id: `G${"A".repeat(55)}` }), { status: 200 })) as typeof fetch;
  assert.equal(await resolveDestination("alice", "https://example.test", mockFetch), `G${"A".repeat(55)}`);
});

test("SEP-7 link and validation", () => {
  const address = `G${"A".repeat(55)}`;
  const uri = createPaymentUri(address, "0.005", "XLM", "12", "MEMO_ID");
  assert.match(uri, /^web\+stellar:pay\?/);
  assert.match(uri, /amount=0\.005/);
  assert.throws(() => createPaymentUri(address, "-1"));
});
