# Stellar TOML Validator

Node CLI that validates a domain's SEP-1 `stellar.toml`.

## Requirements

- Node.js 18 or newer
- Network access to the target domain

## Setup

```bash
cd tools/stellar-toml-validator
npm install
```

## Usage

```bash
npm start -- stellar.org
npx stellar-toml-validate stellar.org
npx stellar-toml-validate stellar.org --json
```

The CLI fetches `https://<domain>/.well-known/stellar.toml`, verifies CORS and
content type, parses TOML, checks required SEP-1 fields and HTTPS URLs, and
contacts `FEDERATION_SERVER`. It exits with code 1 when validation fails.

When installed locally, run the CLI directly:

```bash
./bin/stellar-toml-validate.js stellar.org
```

## Tests

```bash
npm test
```

## JSON output

```json
{
  "ok": false,
  "domain": "example.com",
  "errors": ["Missing CORS header Access-Control-Allow-Origin: *"]
}
```
