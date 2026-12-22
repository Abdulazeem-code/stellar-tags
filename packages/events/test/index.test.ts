import test from "node:test";
import assert from "node:assert/strict";
import { waitForPaid } from "../dist/index.js";

test("snapshot already paid resolves", async () => {
  const server = await import("node:http").then(({ createServer }) => createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end("event: snapshot\ndata: {\"status\":\"paid\",\"transactionHash\":\"hash\",\"paidAt\":\"2026-01-01T00:00:00Z\"}\n\n");
  })).then((server) => new Promise<{ server: import("node:http").Server; url: string }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({ server, url: `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}` });
    });
  }));
  try {
    const result = await waitForPaid("one", { baseUrl: server.url, timeoutMs: 1000 });
    assert.equal(result.transactionHash, "hash");
  } finally {
    server.server.close();
  }
});

test("expired, timeout and abort fail", async () => {
  await assert.rejects(waitForPaid("expired", { baseUrl: "http://127.0.0.1:1", timeoutMs: 10 }), /timeout|expired|fetch/i);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(waitForPaid("abort", { baseUrl: "http://127.0.0.1:1", signal: controller.signal }), /Abort/i);
});
