# Tag Registry Indexer

Node/Soroban service that polls a `tag_registry` contract through Soroban RPC
and stores register, transfer, renew, and release events in SQLite.

## Requirements

- Node.js 20 or newer
- A Soroban RPC endpoint
- A deployed tag registry contract ID

## Setup

```bash
cd indexers/tag-registry
cp .env.example .env
npm install
```

Set `SOROBAN_RPC_URL` and `TAG_REGISTRY_CONTRACT_ID` in `.env`. The contract ID
must be a real contract ID for testnet.

## Run

```bash
npm start
```

The indexer polls `getEvents`, persists the RPC cursor, and stores events in
`tag-registry.db` by default. Restarting the process resumes from the stored
cursor.

Environment variables:

- `SOROBAN_RPC_URL` - Soroban RPC URL
- `TAG_REGISTRY_CONTRACT_ID` - contract ID to filter
- `START_LEDGER` - first ledger for a fresh database
- `POLL_INTERVAL_MS` - polling interval, default 5000
- `PAGE_LIMIT` - getEvents page size, default 200
- `RETENTION_COUNT` - maximum stored events, default 100000
- `DB_PATH` - SQLite database path
- `PORT` - read API port, default 3001

## Read API

```text
GET /health
GET /tags/:name
GET /owners/:address
```

`GET /tags/:name` returns the current owner and ordered history. Released tags
have a `null` owner. `GET /owners/:address` returns tags and events associated
with the address.

## Docker

```bash
docker build -t tag-registry-indexer .
docker run --env-file .env -p 3001:3001 -v tag-indexer-data:/app/data \
  -e DB_PATH=/app/data/tag-registry.db tag-registry-indexer
```

## Tests

```bash
npm test
```

Tests use recorded RPC-shaped fixtures and an isolated temporary SQLite database.
