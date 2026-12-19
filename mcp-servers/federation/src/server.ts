import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  DEFAULT_API_BASE_URL,
  FederationClientOptions,
  handleLookupAddress,
  handleResolveTag,
  lookupAddressInputSchema,
  normalizeBaseUrl,
  resolveTagInputSchema,
} from './tools.js';

export function createFederationServer(options: FederationClientOptions = {}): McpServer {
  const apiBaseUrl = normalizeBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const clientOptions: FederationClientOptions = {
    apiBaseUrl,
    fetchImpl: options.fetchImpl,
  };

  const server = new McpServer({
    name: 'stellar-tags-federation',
    version: '1.0.0',
  });

  server.tool(
    'resolve_tag',
    'Resolve a Stellar Tag (SEP-0002, e.g. alice*stellar-tags.onrender.com) to a Stellar account ID (G...) and optional memo. Read-only.',
    resolveTagInputSchema.shape,
    async (args) => handleResolveTag(args, clientOptions)
  );

  server.tool(
    'lookup_address',
    'Look up the primary Stellar Tag registered for a Stellar public key (G...). Read-only.',
    lookupAddressInputSchema.shape,
    async (args) => handleLookupAddress(args, clientOptions)
  );

  return server;
}
