# stellar-tags-payment-requests

Python 3.9+ client for creating, reading, and cancelling [Stellar Tags](https://stellar-tags.onrender.com) payment requests.

- `create_payment_request(...)` sends `POST /payment-requests` with a random `Idempotency-Key` and SEP-53 signature headers.
- `get_payment_request(id)` reads a request's status.
- `cancel_payment_request(id, signer=...)` signs and cancels a pending request.
- Amounts accept `Decimal` or strings with at most 7 decimal places (Stellar stroop precision).
- API errors map every documented error code to a typed `APIError` subclass.
- The core client uses only the Python standard library. `keypair_signer(secret)` uses `stellar-sdk` from the optional `signing` extra.

## Install

```sh
python -m pip install stellar-tags-payment-requests
```

For local development, tests, and the optional signing helper:

```sh
python -m pip install -e ".[dev,signing]"
pytest
mypy --strict
ruff check .
```

Copy `.env.example` and set your testnet API URL and webhook secret (never commit real secrets):

```sh
cp .env.example .env
```

## Flask invoice example

A merchant creates an invoice for `alice*stellartags.xyz`. The signer signs `payment-request:<lowercase-tag>` with the merchant's Stellar secret seed.

```python
import os
from decimal import Decimal

from flask import Flask, abort, jsonify, request
from stellar_tags_payment_requests import (
    APIError,
    PaymentRequestsClient,
    keypair_signer,
)

app = Flask(__name__)
client = PaymentRequestsClient(os.environ.get("STELLAR_TAGS_API_URL"))
signer = keypair_signer(os.environ["STELLAR_MERCHANT_SECRET"])


@app.post("/invoices")
def create_invoice():
    body = request.get_json(force=True)
    try:
        created = client.create_payment_request(
            tag=body["tag"],
            amount=Decimal(str(body["amount"])),
            signer=signer,
            asset=body.get("asset", "XLM"),
            description=body.get("description"),
            expires_at=body.get("expiresAt"),
        )
    except APIError as error:
        return jsonify({"error": {"code": error.code, "message": error.message}}), error.status_code

    return jsonify(
        {
            "id": created.data.id,
            "status": created.data.status,
            "pay_link": created.link,
            "sep7": created.sep7,
        }
    ), 201


@app.get("/invoices/<request_id>")
def get_invoice(request_id: str):
    try:
        invoice = client.get_payment_request(request_id)
    except APIError as error:
        if error.code == "NOT_FOUND":
            abort(404)
        raise
    return jsonify({"id": invoice.id, "status": invoice.status})


@app.post("/invoices/<request_id>/cancel")
def cancel_invoice(request_id: str):
    try:
        cancelled = client.cancel_payment_request(request_id, signer=signer)
    except APIError as error:
        return jsonify({"error": {"code": error.code, "message": error.message}}), error.status_code
    return jsonify({"id": cancelled.id, "status": cancelled.status})
```

Test the setup without real keys by using `keypair_signer(Keypair.random().secret)` from `stellar_sdk`.

## Signers

A signer is a callable `(message: str) -> (signature_b64, address)`:

```python
def my_signer(message: str) -> tuple[str, str]:
    # Sign the SEP-53 hash: sha256("Stellar Signed Message:\n" + message)
    # with the tag owner's Ed25519 key, base64-encode the signature.
    return signature_b64, "G..."
```

`keypair_signer(secret)` builds this callable with `stellar-sdk`:

```python
from stellar_tags_payment_requests import keypair_signer

signer = keypair_signer("S...")  # throwaway testnet secret
```

## API and errors

`PaymentRequestsClient(base_url=None, timeout=30.0)` defaults to `STELLAR_TAGS_API_URL` or `https://stellar-tags.onrender.com/api/v1`. Module-level functions accept the same `base_url` and `timeout` options.

`create_payment_request` returns a `CreateResponse` with `data`, `link`, and `sep7`. `get_payment_request` and `cancel_payment_request` return a `PaymentRequest`.

API errors raise an `APIError` subclass with `status_code`, `code`, `message`, `details`, `correlation_id`, and `reference_id`. The classes are listed in `ERROR_CLASS_BY_CODE`: `InvalidInputError`, `UnauthenticatedError`, `ForbiddenError`, `NotFoundError`, `MethodNotAllowedError`, `ConflictError`, `PayloadTooLargeError`, `UnsupportedMediaTypeError`, `ValidationFailedError`, `RateLimitedError`, `InternalServerError`, `UpstreamError`, and `ServiceUnavailableError`. Invalid local parameters raise `ValidationError`.
