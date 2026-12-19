# Go merchant service

A typed `net/http` merchant example backed by SQLite (`modernc.org/sqlite`). It creates invoices with unique memos, builds SEP-7 links, verifies timestamp-bound Stellar Tags webhooks, and exposes invoice status.

## Run

Requires Go 1.22+.

```bash
cd examples/go-merchant
cp .env.example .env
go run .
```

Environment variables are read directly by the process (a `.env` file is not loaded automatically). Export the values from `.env.example`, or run `set -a; source .env; set +a` on macOS/Linux.

Create an invoice:

```bash
curl -X POST http://localhost:8080/invoices \
  -H 'Content-Type: application/json' \
  -d '{"amount":"10"}'
```

The response contains `sep7_link` and `pay_link`, as well as the unique memo. Get status with `GET /invoices/<id>` (the service also accepts `/invoices/:id`).

## Testnet walkthrough

1. Fund a Stellar testnet keypair and put its public key in `DESTINATION`.
2. Set `AMOUNT` and a non-secret development `WEBHOOK_SECRET`; configure the same secret in the webhook sender.
3. Start the service and create an invoice.
4. Open `sep7_link`/`pay_link` in a Stellar testnet wallet and send exactly the invoice amount using its memo.
5. Send a matching signed webhook to `POST /webhooks/stellar-tags`.
6. Query `GET /invoices/<id>` until `status` is `paid`.

The timestamp-bound signature is HMAC-SHA256 over `<Stellar-Timestamp> + "." + raw-body`, hex encoded. Legacy `X-Webhook-Signature` body-only verification is disabled unless `ALLOW_LEGACY_WEBHOOKS=true`.

## Test and Docker

```bash
go test ./...
docker build -t go-merchant .
docker run --rm -p 8080:8080 \
  -e DESTINATION='G...replace-with-testnet-public-key' \
  -e WEBHOOK_SECRET='replace-with-webhook-secret' \
  go-merchant
```
