# Stellar Tags Federation MCP Server

A read-only [Model Context Protocol (MCP)](https://modelcontextprotocol.io) stdio server written in TypeScript that gives AI assistants safe lookup tools for [Stellar Tags](https://github.com/Abdulazeem-code/stellar-tags):

- `resolve_tag`: Resolves a Stellar Tag (`name*domain`) to a Stellar account ID (`G...`) and optional memo via `GET /federation?q=<tag>&type=name`.
- `lookup_address`: Resolves a Stellar public key (`G...`) to its primary Stellar Tag via `GET /lookup?address=<G...>`.

**Read-only by design**: requires no private keys, no API tokens, and cannot submit payments.

## Setup & Local Development

Requires Node.js 20+.

```bash
cd mcp-servers/federation
npm install
npm run build
npm test
```

To run the stdio server directly:

```bash
STELLAR_TAGS_API_URL=https://stellar-tags.onrender.com npm start
```

You can also pass `--api-base-url <url>` as a CLI argument (defaults to the public testnet API `https://stellar-tags.onrender.com`; `/api/v1` prefixes are also supported). See [.env.example](./.env.example).

## Adding to an MCP Client Config

After running `npm install && npm run build` inside `mcp-servers/federation`, register the server in your MCP client configuration (for example Claude Desktop's `claude_desktop_config.json`, Cursor's `.cursor/mcp.json`, or any MCP-compatible host):

```json
{
  "mcpServers": {
    "stellar-tags-federation": {
      "command": "node",
      "args": [
        "/absolute/path/to/stellar-tags/mcp-servers/federation/dist/src/index.js"
      ],
      "env": {
        "STELLAR_TAGS_API_URL": "https://stellar-tags.onrender.com"
      }
    }
  }
}
```

## Available Tools

### `resolve_tag`

Resolves a SEP-0002 Stellar Tag to a Stellar address and optional memo.

- **Arguments**:
  - `tag` (`string`, required): Stellar Tag in `<name>*<domain>` format (e.g. `alice*stellar-tags.onrender.com`).
- **Response**:
  ```json
  {
    "stellar_address": "alice*stellar-tags.onrender.com",
    "account_id": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
    "memo_type": "text",
    "memo": "optional-memo"
  }
  ```

### `lookup_address`

Looks up the primary Stellar Tag registered for a Stellar public key.

- **Arguments**:
  - `address` (`string`, required): Valid 56-character Stellar Ed25519 public key (`G...`).
- **Response**:
  ```json
  {
    "username": "alice*stellar-tags.onrender.com",
    "address": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7"
  }
  ```
