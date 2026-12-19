# Flask merchant example

A minimal Flask shop that creates invoices with unique Stellar text memos, renders SEP-7 payment links and locally generated QR codes, and confirms payments from signed Stellar Tags webhooks.

## Setup

Requires Python 3.10+.

```bash
cd examples/flask-merchant
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Set `DESTINATION` to a testnet public key and set `WEBHOOK_SECRET` to the secret configured for the merchant in the Stellar Tags platform. Keep `ALLOW_LEGACY_WEBHOOKS=false` unless a legacy integration explicitly opts in. This example expects XLM unless both `ASSET_CODE` and `ASSET_ISSUER` are set.

```bash
flask --app app run --debug
```

Open http://127.0.0.1:5000, choose **Checkout**, and open the generated SEP-7 link in a Stellar testnet wallet. The order page polls `/api/orders/<id>` and changes to `paid` after a matching webhook.

## Testnet walkthrough

1. Create and fund a testnet wallet/keypair, for example with Stellar Laboratory or Friendbot.
2. Put its public key in `DESTINATION`, use a small `AMOUNT`, and configure the same `WEBHOOK_SECRET` in your webhook sender.
3. Start the app and create a checkout.
4. Copy the memo from the order page or scan its QR. Send the configured amount to `DESTINATION` with exactly that memo.
5. Deliver a webhook to `http://127.0.0.1:5000/webhooks/stellar-tags` signed with `Stellar-Timestamp` and `Stellar-Signature`, or with your platform's test sender.
6. Refresh/poll the order page; exact payment matching is confirmed as `paid`. Underpayments and wrong memos are not accepted.

Example timestamp-bound signature (Unix shell; replace placeholders):

```bash
timestamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
body='{"memo":"ORDER-MEMO","amount":"10"}'
signature="$(printf '%s.%s' "$timestamp" "$body" | openssl dgst -sha256 -hmac 'replace-with-webhook-secret' -hex | sed 's/^.* //')"
curl -X POST http://127.0.0.1:5000/webhooks/stellar-tags \
  -H "Content-Type: application/json" \
  -H "Stellar-Timestamp: $timestamp" \
  -H "Stellar-Signature: $signature" \
  --data "$body"
```

## Tests

```bash
pytest
```
