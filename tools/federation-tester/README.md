# Federation Tester

Node CLI that checks a SEP-2 federation server for common compliance errors.

## Requirements

- Node.js 18 or newer

## Setup

```bash
cd tools/federation-tester
npm install
```

## Usage

```bash
npm start -- <federation-url> --name "<known name*domain>" --id "<known G...>"
npx federation-test <federation-url> --name "alice*example.com" --id "G..."
npx federation-test <federation-url> --name "alice*example.com" --id "G..." --json
```

The CLI checks:

- `type=name` known-name lookup
- `type=id` known-account lookup
- Unknown names return HTTP 404
- Unsupported types return an error status
- `Access-Control-Allow-Origin` is present
- `account_id`, `stellar_address`, and memo fields are valid

It prints a pass/fail table and exits with code 1 if any check fails.

## Tests

```bash
npm test
```

The tests start local HTTP fixture servers for a compliant server and several
broken implementations.

## JSON output

```json
{
  "ok": false,
  "url": "https://example.com/federation",
  "checks": [
    { "name": "CORS header", "ok": false, "detail": "Missing Access-Control-Allow-Origin header" }
  ]
}
```
