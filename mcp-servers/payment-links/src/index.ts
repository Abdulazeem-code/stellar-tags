#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createPaymentLinksServer } from "./server.js";

async function main(): Promise<void> {
  const server = createPaymentLinksServer({
    apiBaseUrl: process.env.STELLAR_TAGS_API_URL,
  });
  await server.connect(new StdioServerTransport());
}

main().catch((error) => {
  process.stderr.write(`stellar-tags-mcp-payment-links fatal error: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
