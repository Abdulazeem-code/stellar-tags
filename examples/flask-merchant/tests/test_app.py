import hashlib
import hmac
import json
from datetime import datetime, timezone

from app import create_app


def signed_headers(secret, body, timestamp=None):
    timestamp = timestamp or datetime.now(timezone.utc).isoformat()
    signature = hmac.new(
        secret.encode(), (timestamp + ".").encode() + body, hashlib.sha256
    ).hexdigest()
    return {"Stellar-Timestamp": timestamp, "Stellar-Signature": signature}


def test_signature_rejects_expired_and_future_timestamps(tmp_path):
    secret = "test-secret"
    app = create_app({
        "TESTING": True,
        "DATABASE": str(tmp_path / "test.db"),
        "WEBHOOK_SECRET": secret,
    })
    body = b'{"memo":"none","amount":"10"}'
    expired = "2000-01-01T00:00:00+00:00"
    response = app.test_client().post(
        "/webhooks/stellar-tags",
        data=body,
        headers=signed_headers(secret, body, expired),
    )
    assert response.status_code == 401
    assert response.get_json()["error"] == "TIMESTAMP_EXPIRED"

    future = "2099-01-01T00:00:00+00:00"
    response = app.test_client().post(
        "/webhooks/stellar-tags",
        data=body,
        headers=signed_headers(secret, body, future),
    )
    assert response.status_code == 401
    assert response.get_json()["error"] == "TIMESTAMP_TOO_FAR_IN_FUTURE"


def test_webhook_verification_and_order_matching(tmp_path):
    secret = "test-secret"
    app = create_app({
        "TESTING": True,
        "DATABASE": str(tmp_path / "test.db"),
        "WEBHOOK_SECRET": secret,
        "AMOUNT": "10",
    })
    client = app.test_client()
    client.post("/checkout")
    with app.test_client() as c:
        # Fetch the order created above from the database by using the webhook match below.
        pass
    import sqlite3
    with sqlite3.connect(tmp_path / "test.db") as db:
        memo = db.execute("select memo from orders").fetchone()[0]
    body = json.dumps({"memo": memo, "amount": "10"}, separators=(",", ":")).encode()
    response = client.post(
        "/webhooks/stellar-tags",
        data=body,
        headers=signed_headers(secret, body),
        content_type="application/json",
    )
    assert response.status_code == 200


def test_underpaid_wrong_memo_and_idempotency(tmp_path):
    secret = "test-secret"
    app = create_app({
        "TESTING": True,
        "DATABASE": str(tmp_path / "test.db"),
        "WEBHOOK_SECRET": secret,
        "AMOUNT": "10",
    })
    client = app.test_client()
    client.post("/checkout")
    import sqlite3
    with sqlite3.connect(tmp_path / "test.db") as db:
        memo = db.execute("select memo from orders").fetchone()[0]

    underpaid = json.dumps({"memo": memo, "amount": "9"}).encode()
    assert client.post("/webhooks/stellar-tags", data=underpaid, headers=signed_headers(secret, underpaid)).status_code == 422
    wrong = json.dumps({"memo": "wrong", "amount": "10"}).encode()
    assert client.post("/webhooks/stellar-tags", data=wrong, headers=signed_headers(secret, wrong)).status_code == 404

    paid = json.dumps({"memo": memo, "amount": "10"}).encode()
    headers = signed_headers(secret, paid)
    assert client.post("/webhooks/stellar-tags", data=paid, headers=headers).status_code == 200
    assert client.post("/webhooks/stellar-tags", data=paid, headers=headers).status_code == 200
