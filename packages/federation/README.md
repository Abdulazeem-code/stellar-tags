# @stellar-tags/federation

Dependency-free SEP-2 federation and Stellar Tags resolver for **Node.js 20+** and
**modern browsers** (uses only global `fetch`, `URL`, and `AbortController`).

## Features

- `resolveTag(tag, { baseUrl?, timeoutMs?, signal?, fetch? })` — resolves `name*domain` tags to `{ accountId, stellarAddress?, memo?, memoType? }`, or `null` on `404`.
- `lookupAddress(address, { baseUrl?, timeoutMs?, signal?, fetch? })` — reverse-looks up the primary tag of a `G...` address via `GET /lookup`, or `null` on `404`.
- `discoverFederationServer(domain, { timeoutMs?, signal?, fetch? })` — fetches `https://<domain>/.well-known/stellar.toml` and parses `FEDERATION_SERVER`.
- Built-in validation: `parseTag` and `isValidStellarAddress` (base32 + version byte + CRC16-XMODEM checksum with no Stellar SDK dependency).
- Typed errors: `FederationError`, `ValidationError`, `NetworkError`, and `HttpError`.
- Dual ESM (`dist/index.js`) and CJS (`dist/index.cjs`) builds with TypeScript definitions (`dist/index.d.ts`).

## Setup & Development

Run these commands from `packages/federation/`:

```sh
npm install
npm run typecheck
npm test
```

`npm test` builds the ESM, CJS, and `.d.ts` bundles into `dist/` and runs the unit test suite with `node --test`.

## Usage

### Node.js (ESM)

```js
import {
  resolveTag,
  lookupAddress,
  discoverFederationServer,
} from "@stellar-tags/federation";

// Auto-discover FEDERATION_SERVER from https://example.com/.well-known/stellar.toml
const resolved = await resolveTag("alice*example.com");
console.log(resolved);
// { accountId: "G...", memo: "...", memoType: "text" } | null

// Resolve directly against Stellar Tags public testnet API
const tag = await resolveTag("alice*stellartags.xyz", {
  baseUrl: "https://stellar-tags.onrender.com",
});

// Reverse lookup primary tag for a Stellar address
const primaryTag = await lookupAddress(
  "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  { baseUrl: "https://stellar-tags.onrender.com" },
);

// Discover only the federation endpoint URL
const fedUrl = await discoverFederationServer("stellartags.xyz");
```

### Node.js (CommonJS)

```js
const { resolveTag, lookupAddress } = require("@stellar-tags/federation");

(async () => {
  const result = await resolveTag("alice*stellartags.xyz", {
    baseUrl: "https://stellar-tags.onrender.com",
  });
  console.log(result);
})();
```

### Browser

```html
<script type="module">
  import { resolveTag, HttpError, NetworkError } from "./dist/index.js";

  try {
    const res = await resolveTag("alice*stellartags.xyz", {
      baseUrl: "https://stellar-tags.onrender.com",
      timeoutMs: 8000,
    });
    if (!res) {
      console.log("Tag not found");
    } else {
      console.log("Pay to:", res.accountId, res.memo ?? "");
    }
  } catch (err) {
    if (err instanceof HttpError) {
      console.error(`API error ${err.status} (${err.code}): ${err.message}`);
    } else if (err instanceof NetworkError) {
      console.error(err.isTimeout ? "Request timed out" : "Network error");
    }
  }
</script>
```

## Error Handling

| Class | `code` examples | When thrown |
| --- | --- | --- |
| `ValidationError` | `INVALID_INPUT`, `INVALID_ADDRESS` | Malformed tag, invalid `G...` checksum, invalid domain/URL |
| `NetworkError` | `TIMEOUT`, `NETWORK_ERROR` | Transport error, abort, or timeout (`err.isTimeout === true`) |
| `HttpError` | Server's `error.code`, `CLIENT_ERROR`, `SERVER_ERROR` | Non-2xx HTTP status (except `404` on `resolveTag` / `lookupAddress`) |
| `FederationError` | `MISSING_FEDERATION_SERVER`, `INVALID_RESPONSE` | `stellar.toml` lacks `FEDERATION_SERVER` or response JSON is missing required fields |
