# SEP-10 web authentication

Let a wallet prove it controls a Stellar account and receive a short-lived bearer token, following [SEP-0010](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0010.md). The spec is the source of truth.

> Back to the [README](../README.md). Environment variables are listed in [Configuration](configuration.md); endpoint details in the [API reference](api-reference.md#sep-10-web-authentication).

## How it works

1. The wallet reads `WEB_AUTH_ENDPOINT` and `SIGNING_KEY` from `/.well-known/stellar.toml`.
2. `GET /auth?account=G...` returns a challenge: a transaction signed by the server with a sequence number of `0`, so it can never be submitted to the network.
3. The wallet checks the challenge against `SIGNING_KEY`, signs it with the account key, and sends it to `POST /auth`.
4. The server verifies the signatures, consumes the challenge so it works once, and returns `{ "token": "<jwt>" }`.

SEP-10 is off until `SEP10_SIGNING_SECRET` is set. While off, `/auth` answers `404` and `stellar.toml` is unchanged.

## Endpoints

| Endpoint | Purpose |
| --- | --- |
| `GET /.well-known/stellar.toml` | Publishes `NETWORK_PASSPHRASE`, `SIGNING_KEY` and `WEB_AUTH_ENDPOINT` |
| `GET /auth` | Issue a challenge |
| `POST /auth` | Exchange a signed challenge for a JWT |

Both `/auth` methods send `Access-Control-Allow-Origin: *`, as SEP-10 requires. Errors use the flat `{ "error": "..." }` body from the spec, not the platform error envelope.

### stellar.toml

```toml
FEDERATION_SERVER="https://example.com/federation"
NETWORK_PASSPHRASE="Test SDF Network ; September 2015"
SIGNING_KEY="G..."
WEB_AUTH_ENDPOINT="https://example.com/auth"
```

### Errors

| Status | `GET /auth` | `POST /auth` |
| --- | --- | --- |
| `400` | Bad `account`, `memo` or `home_domain`; `memo` with a muxed `M...` account | Missing `transaction`; challenge unknown, expired or already used; malformed challenge |
| `401` | | Signatures do not meet the account's medium threshold |
| `404` | SEP-10 disabled | SEP-10 disabled |
| `503` | Redis unavailable | Redis, Horizon or JWT signing unavailable |

## JWT

Signed with RS256 using `JWT_PRIVATE_KEY`; verify it with the key at `/.well-known/jwks.json`. Without JWT keys configured, `POST /auth` returns `503`.

| Claim | Value |
| --- | --- |
| `iss` | `WEB_AUTH_ENDPOINT` |
| `sub` | The account, or `G...:<memo>` when the challenge carried a memo |
| `iat`, `exp` | Issue time and expiry (`SEP10_JWT_EXPIRY`, default `24h`) |
| `jti` | SHA-256 of the challenge transaction |
| `home_domain` | `SEP10_HOME_DOMAIN` |
| `client_domain` | Only when the challenge carried a client domain |

## Routes that accept the token

Send it as `Authorization: Bearer <token>`.

| Route | Status |
| --- | --- |
| `/auth/api-keys` (create, list, revoke, rotate) | Accepted. These routes verify any token signed with the server key, so SEP-10 and email-verified tokens both pass |
| `GET /users/:username/activity` | Pending #1058. Until it lands, use the `X-Stellar-Signature` flow |

## Example

A complete Node.js script (Node 18+). It fetches the server's signing key, requests a challenge, verifies and signs it with a testnet keypair, exchanges it for a token and calls `GET /users/:username/activity`.

```bash
npm install @stellar/stellar-sdk
```

Start the stack with SEP-10 enabled. Create a dedicated signing key with `node -e "console.log(require('@stellar/stellar-sdk').Keypair.random().secret())"`, along with the RSA pair described in [Configuration](configuration.md):

```bash
SEP10_SIGNING_SECRET=S... SEP10_HOME_DOMAIN=localhost docker compose --profile dev up
```

Then run the script with a testnet account that has a registered tag:

```bash
CLIENT_SECRET=S... USERNAME='ada*localhost' HOME_DOMAIN=localhost node sep10-example.js
```

```js
const { Keypair, Transaction, WebAuth } = require('@stellar/stellar-sdk');

const API = process.env.API_URL || 'http://localhost:5000';
const HOME_DOMAIN = process.env.HOME_DOMAIN || 'localhost';
const client = Keypair.fromSecret(process.env.CLIENT_SECRET);
const username = process.env.USERNAME;

const request = async (path, options) => {
  const res = await fetch(`${API}${path}`, options);
  const body = await res.json();
  if (!res.ok) throw new Error(`${path} ${res.status}: ${body.error || JSON.stringify(body)}`);
  return body;
};

async function main() {
  const toml = await (await fetch(`${API}/.well-known/stellar.toml`)).text();
  const serverKey = toml.match(/^SIGNING_KEY="(G\w+)"/m)?.[1];
  if (!serverKey) throw new Error('SEP-10 is not enabled on this server');

  const { transaction, network_passphrase: passphrase } = await request(
    `/auth?account=${client.publicKey()}&home_domain=${HOME_DOMAIN}`,
  );

  WebAuth.readChallengeTx(transaction, serverKey, passphrase, HOME_DOMAIN, HOME_DOMAIN);

  const challenge = new Transaction(transaction, passphrase);
  challenge.sign(client);

  const { token } = await request('/auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transaction: challenge.toXDR() }),
  });

  const activity = await request(`/users/${encodeURIComponent(username)}/activity?limit=5`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  console.log(JSON.stringify(activity, null, 2));
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
```

The account does not need to exist on the network: the server then accepts the account's master key alone. For an existing account it checks the signatures against the account's signers and medium threshold on Horizon. Never log `CLIENT_SECRET`, signatures or the token.
