# @stellar-tags/payment-requests

Dependency-free client for creating, reading, and cancelling Stellar Tags payment
requests in **Node.js 20+** and **modern browsers**.

No secret key ever passes through this package: signing is delegated to a
caller-provided callback `(message) => Promise<{ signature, address }>`.

## Features

- `createPaymentRequest(input, { signer, baseUrl?, idempotencyKey?, timeoutMs?, signal?, fetch? })`
- `getPaymentRequest(id, { baseUrl?, timeoutMs?, signal?, fetch? })`
- `cancelPaymentRequest(id, { signer, tag?, baseUrl?, timeoutMs?, signal?, fetch? })`
- Helpers: `buildPaymentRequestMessage(tag)` and `validateAmount(amount)` (enforces positive decimal strings with at most 7 decimal places; rejects floats).
- Typed `StellarTagsError` exposing `code`, `message`, `status`, `details`, `correlationId`, and `referenceId`.
- Dual ESM (`dist/index.js`) and CJS (`dist/index.cjs`) builds with TypeScript definitions (`dist/index.d.ts`).

## Setup & Development

Run these commands from `packages/payment-requests/`:

```sh
npm install
npm run typecheck
npm test
```

`npm test` builds the ESM, CJS, and `.d.ts` bundles into `dist/` and runs the unit test suite with `node --test`.

## Usage

### Server-side signing with `@stellar/stellar-sdk` (SEP-53 hash)

```js
import crypto from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import {
  createPaymentRequest,
  getPaymentRequest,
  cancelPaymentRequest,
  StellarTagsError,
} from "@stellar-tags/payment-requests";

const keypair = Keypair.fromSecret(process.env.STELLAR_SECRET);

const signer = async (message) => {
  const hash = crypto
    .createHash("sha256")
    .update(
      Buffer.concat([
        Buffer.from("Stellar Signed Message:\n"),
        Buffer.from(message),
      ]),
    )
    .digest();
  return {
    signature: keypair.sign(hash).toString("base64"),
    address: keypair.publicKey(),
  };
};

try {
  const { data, link, sep7 } = await createPaymentRequest(
    {
      tag: "alice*stellartags.xyz",
      amount: "25.0000000",
      asset: "XLM",
      description: "Order #42",
    },
    {
      baseUrl: "https://stellar-tags.onrender.com",
      signer,
    },
  );
  console.log("Created:", data.id, link, sep7);

  const fetched = await getPaymentRequest(data.id);
  console.log("Status:", fetched.status);

  const cancelled = await cancelPaymentRequest(data.id, { signer });
  console.log("Cancelled:", cancelled.status);
} catch (err) {
  if (err instanceof StellarTagsError) {
    console.error(`StellarTagsError [${err.code}]: ${err.message}`);
  } else {
    throw err;
  }
}
```

### Browser signing with a wallet callback (e.g. Freighter)

```js
import { createPaymentRequest } from "@stellar-tags/payment-requests";
import { getAddress, signMessage } from "@stellar/freighter-api";

const signer = async (message) => {
  const { address } = await getAddress();
  const { signedMessage } = await signMessage(message, { address });
  return { signature: signedMessage, address };
};

const { data, link, sep7 } = await createPaymentRequest(
  {
    tag: "alice*stellartags.xyz",
    amount: "10.5",
    description: "Coffee",
  },
  {
    baseUrl: "https://stellar-tags.onrender.com",
    signer,
  },
);
```

## Security

- Copy `.env.example` to `.env` for local testing and never commit secret keys.
- `amount` must be a string with at most 7 decimal places; JavaScript numbers/floats are rejected before any request is made.
