#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createFederationServer } from './server.js';
import { DEFAULT_API_BASE_URL } from './tools.js';

function resolveApiBaseUrlFromArgs(argv: string[], env: NodeJS.ProcessEnv): string {
  const flagIndex = argv.indexOf('--api-base-url');
  if (flagIndex !== -1 && argv[flagIndex + 1]) {
    return argv[flagIndex + 1];
  }
  const inlineFlag = argv.find((arg) => arg.startsWith('--api-base-url='));
  if (inlineFlag) {
    return inlineFlag.slice('--api-base-url='.length);
  }
  return env.STELLAR_TAGS_API_URL || DEFAULT_API_BASE_URL;
}

async function main(): Promise<void> {
  const apiBaseUrl = resolveApiBaseUrlFromArgs(process.argv.slice(2), process.env);
  const server = createFederationServer({ apiBaseUrl });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`stellar-tags-mcp-federation fatal error: ${message}\n`);
  process.exit(1);
});
