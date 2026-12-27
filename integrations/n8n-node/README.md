# n8n-nodes-stellar-tags

n8n community node package for [Stellar Tags](https://github.com/Abdulazeem-code/stellar-tags). It enables no-code workflows to resolve SEP-0002 Stellar tags, look up primary tags for Stellar public addresses, retrieve payment request status, and trigger automations from signature-verified Stellar Tags webhooks.

Default network: Stellar Testnet (`https://stellar-tags.onrender.com`).

## Nodes Included

### 1. Stellar Tags (`stellarTags`)

Action node supporting three operations against the Stellar Tags public API:

- **Resolve Tag** (`GET /federation?q=<name*domain>&type=name`): Resolves a SEP-0002 tag (for example `alice*stellar-tags.onrender.com`) to `{ found, stellar_address, account_id, memo_type?, memo? }`. Optionally discovers `FEDERATION_SERVER` from `https://<domain>/.well-known/stellar.toml`.
- **Lookup Address** (`GET /lookup?address=<G...>`): Validates a Stellar `G...` public key (base32 + CRC16-XMODEM checksum) and returns its primary tag `{ found, username, address }`.
- **Get Payment Request** (`GET /payment-requests/:id`): Fetches a payment request by ID and returns `{ found, id, tag, destination, amount, asset, memoType, memo, description, status, expiresAt, paidAt, transactionHash }`.

Each operation includes an **Options** collection for:
- **Base URL** (defaults to `https://stellar-tags.onrender.com`; `/api/v1` base paths are also supported)
- **Discover Federation Server via stellar.toml** (for `Resolve Tag`)
- **Ignore Not Found (404)** (returns `{ found: false, ... }` instead of throwing an error)
- **Timeout (ms)** (defaults to `10000`)

### 2. Stellar Tags Webhook Trigger (`stellarTagsWebhookTrigger`)

Webhook trigger node that verifies incoming Stellar Tags webhook signatures over the exact raw request bytes before emitting the event to your workflow:

- Verifies `Stellar-Signature`: lowercase hex HMAC-SHA256 of `<Stellar-Timestamp> + "." + <raw body>` using the credential's `Webhook Secret` and constant-time comparison (`crypto.timingSafeEqual`).
- Enforces `Stellar-Timestamp` ISO-8601 UTC freshness: rejects timestamps older than `300` seconds (`TIMESTAMP_EXPIRED`, configurable via **Timestamp Tolerance (Seconds)**) or more than `60` seconds in the future (`TIMESTAMP_TOO_FAR_IN_FUTURE`).
- Never re-serializes parsed JSON before verification. Requests without a raw body buffer are rejected with HTTP `400`.
- Supports opting into legacy body-only `X-Webhook-Signature` via **Allow Legacy Signature** (disabled by default).
- Filters verified events by **Events** (`[All]`, `payment.received`, `payment_request.paid`, `payment_request.expired`, `payment_request.cancelled`).

### Credential: Stellar Tags API (`stellarTagsApi`)

Used by **Stellar Tags Webhook Trigger**:
- **Base URL**: Stellar Tags server URL (default: `https://stellar-tags.onrender.com`)
- **Webhook Secret**: Secret returned when registering your webhook URL on Stellar Tags (stored encrypted by n8n; never commit real secrets)

## Setup & Development

Run these exact steps from `integrations/n8n-node/`:

```sh
cp .env.example .env
npm install
npm run lint
npm run typecheck
npm test
```

What each script runs:
- `npm run lint`: Runs ESLint with `@n8n/eslint-plugin-community-nodes` and `eslint-plugin-n8n-nodes-base` (the community node ruleset replacing the deprecated `n8n-node-dev` tool).
- `npm run typecheck`: Type-checks all TypeScript sources with `tsc --noEmit`.
- `npm run build`: Compiles TypeScript sources and copies SVG icons into `dist/`.
- `npm test`: Runs `npm run build` and executes unit tests with `node --test test/*.test.mjs`.

## Installing Locally in n8n

After building the package in `integrations/n8n-node/`:

```sh
npm run build
npm link
mkdir -p ~/.n8n/custom
cd ~/.n8n/custom
npm init -y
npm link n8n-nodes-stellar-tags
```

Restart your local n8n instance (`n8n start`) and search for **Stellar Tags** and **Stellar Tags Webhook Trigger** in the node palette.

To register your n8n webhook URL with Stellar Tags, copy the production/test webhook URL shown in the **Stellar Tags Webhook Trigger** node, register it on Stellar Tags (`POST /api/v1/webhooks` or the dashboard), and paste the returned webhook secret into your **Stellar Tags API** credential in n8n.

## Example Workflow JSON

Import this JSON directly into n8n (**Workflows -> Import from File / Clipboard**). When a `payment_request.paid` webhook arrives and passes `Stellar-Signature` + `Stellar-Timestamp` verification, it fetches the full payment request and resolves the merchant tag:

```json
{
  "name": "Stellar Tags Verified Payment Flow",
  "nodes": [
    {
      "parameters": {
        "events": ["payment_request.paid"],
        "allowLegacySignature": false,
        "toleranceSeconds": 300
      },
      "id": "b1a9f701-0001-4000-8000-000000000001",
      "name": "Stellar Tags Webhook Trigger",
      "type": "n8n-nodes-stellar-tags.stellarTagsWebhookTrigger",
      "typeVersion": 1,
      "position": [240, 300],
      "webhookId": "stellar-tags-payment-webhook",
      "credentials": {
        "stellarTagsApi": {
          "id": "1",
          "name": "Stellar Tags API (Testnet)"
        }
      }
    },
    {
      "parameters": {
        "operation": "getPaymentRequest",
        "paymentRequestId": "={{ $json.data.request_id }}",
        "options": {
          "baseUrl": "https://stellar-tags.onrender.com"
        }
      },
      "id": "b1a9f701-0002-4000-8000-000000000002",
      "name": "Get Payment Request",
      "type": "n8n-nodes-stellar-tags.stellarTags",
      "typeVersion": 1,
      "position": [500, 300]
    },
    {
      "parameters": {
        "operation": "resolveTag",
        "tag": "={{ $json.tag }}",
        "options": {
          "baseUrl": "https://stellar-tags.onrender.com"
        }
      },
      "id": "b1a9f701-0003-4000-8000-000000000003",
      "name": "Resolve Tag",
      "type": "n8n-nodes-stellar-tags.stellarTags",
      "typeVersion": 1,
      "position": [760, 300]
    }
  ],
  "connections": {
    "Stellar Tags Webhook Trigger": {
      "main": [
        [
          {
            "node": "Get Payment Request",
            "type": "main",
            "index": 0
          }
        ]
      ]
    },
    "Get Payment Request": {
      "main": [
        [
          {
            "node": "Resolve Tag",
            "type": "main",
            "index": 0
          }
        ]
      ]
    }
  },
  "active": false,
  "settings": {
    "executionOrder": "v1"
  }
}
```

## Security

- Use `.env.example` placeholders for local testing; never commit real webhook secrets, Stellar secret keys, or API tokens.
- Default API target is the public Stellar Testnet deployment (`https://stellar-tags.onrender.com`).
