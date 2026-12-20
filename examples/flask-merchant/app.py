import base64
import hashlib
import hmac
import io
import json
import os
import sqlite3
import uuid
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.parse import urlencode

from flask import Flask, jsonify, redirect, render_template, request, url_for
import qrcode


ROOT = Path(__file__).resolve().parent


def utc_now():
    return datetime.now(timezone.utc)


def parse_timestamp(value):
    normalized = value[:-1] + "+00:00" if value.endswith(("Z", "z")) else value
    parsed = datetime.fromisoformat(normalized)
    if parsed.tzinfo is None:
        raise ValueError("timestamp must include a timezone")
    return parsed.astimezone(timezone.utc)


def verify_webhook(raw_body, headers, secret, allow_legacy=False, now=None):
    now = now or utc_now()
    headers_lower = {key.lower(): value for key, value in headers.items()}
    signature = headers_lower.get("stellar-signature")
    timestamp = headers_lower.get("stellar-timestamp")

    if signature and timestamp:
        try:
            parsed = parse_timestamp(timestamp)
        except (TypeError, ValueError):
            return False, "TIMESTAMP_EXPIRED"
        age = (now - parsed).total_seconds()
        if age > 300:
            return False, "TIMESTAMP_EXPIRED"
        if age < -60:
            return False, "TIMESTAMP_TOO_FAR_IN_FUTURE"
        expected = hmac.new(
            secret.encode(), (timestamp + ".").encode() + raw_body, hashlib.sha256
        ).hexdigest()
        if not hmac.compare_digest(expected, signature.lower()):
            return False, "INVALID_SIGNATURE"
    else:
        if not allow_legacy:
            return False, "MISSING_HEADER"
        legacy = headers_lower.get("x-webhook-signature")
        if not legacy:
            return False, "MISSING_HEADER"
        expected = hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, legacy.lower()):
            return False, "INVALID_SIGNATURE"

    try:
        payload = json.loads(raw_body)
    except (UnicodeDecodeError, json.JSONDecodeError):
        return False, "INVALID_PAYLOAD"
    if not isinstance(payload, dict):
        return False, "INVALID_PAYLOAD"
    return True, payload


def sep7_pay(destination, amount, memo, asset_code=None, asset_issuer=None):
    params = {
        "destination": destination,
        "amount": str(amount),
        "memo": memo,
        "memo_type": "MEMO_TEXT",
    }
    if asset_code and asset_issuer:
        params["asset_code"] = asset_code
        params["asset_issuer"] = asset_issuer
    return "web+stellar:pay?" + urlencode(params)


def create_app(test_config=None):
    app = Flask(__name__)
    app.config.update(
        SECRET_KEY=os.getenv("FLASK_SECRET_KEY", "development-only"),
        DATABASE=os.getenv("DATABASE", str(ROOT / "orders.db")),
        SHOP_TAG=os.getenv("SHOP_TAG", "shop*example"),
        DESTINATION=os.getenv(
            "DESTINATION", "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"
        ),
        AMOUNT=os.getenv("AMOUNT", "10"),
        ASSET_CODE=os.getenv("ASSET_CODE", ""),
        ASSET_ISSUER=os.getenv("ASSET_ISSUER", ""),
        WEBHOOK_SECRET=os.getenv("WEBHOOK_SECRET", "replace-with-webhook-secret"),
        ALLOW_LEGACY_WEBHOOKS=os.getenv("ALLOW_LEGACY_WEBHOOKS", "false").lower()
        == "true",
    )
    if test_config:
        app.config.update(test_config)

    def connect_db():
        connection = sqlite3.connect(app.config["DATABASE"])
        connection.row_factory = sqlite3.Row
        return connection

    def init_db():
        with connect_db() as db:
            db.execute(
                """CREATE TABLE IF NOT EXISTS orders (
                    id TEXT PRIMARY KEY,
                    memo TEXT UNIQUE NOT NULL,
                    amount TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending',
                    created_at TEXT NOT NULL
                )"""
            )

    init_db()

    @app.get("/")
    def product():
        return render_template(
            "product.html",
            shop_tag=app.config["SHOP_TAG"],
            amount=app.config["AMOUNT"],
        )

    @app.post("/checkout")
    def checkout():
        memo = "order-" + uuid.uuid4().hex[:12]
        amount = app.config["AMOUNT"]
        with connect_db() as db:
            db.execute(
                "INSERT INTO orders (id, memo, amount, status, created_at) VALUES (?, ?, ?, 'pending', ?)",
                (uuid.uuid4().hex, memo, amount, utc_now().isoformat()),
            )
            order = db.execute("SELECT * FROM orders WHERE memo = ?", (memo,)).fetchone()
        return redirect(url_for("order", order_id=order["id"]))

    @app.get("/orders/<order_id>")
    def order(order_id):
        with connect_db() as db:
            row = db.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
        if row is None:
            return "Not found", 404
        sep7 = sep7_pay(
            app.config["DESTINATION"],
            row["amount"],
            row["memo"],
            app.config["ASSET_CODE"] or None,
            app.config["ASSET_ISSUER"] or None,
        )
        return render_template(
            "order.html",
            order=row,
            sep7=sep7,
            shop_tag=app.config["SHOP_TAG"],
        )

    @app.get("/api/orders/<order_id>")
    def order_status(order_id):
        with connect_db() as db:
            row = db.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
        if row is None:
            return jsonify(error="not_found"), 404
        return jsonify(id=row["id"], memo=row["memo"], amount=row["amount"], status=row["status"])

    @app.get("/orders/<order_id>/qr.png")
    def qr(order_id):
        with connect_db() as db:
            row = db.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
        if row is None:
            return "Not found", 404
        sep7 = sep7_pay(
            app.config["DESTINATION"],
            row["amount"],
            row["memo"],
            app.config["ASSET_CODE"] or None,
            app.config["ASSET_ISSUER"] or None,
        )
        output = io.BytesIO()
        qrcode.make(sep7).save(output, format="PNG")
        from flask import Response

        return Response(output.getvalue(), mimetype="image/png")

    @app.post("/webhooks/stellar-tags")
    def webhook():
        raw_body = request.get_data(cache=False)
        valid, result = verify_webhook(
            raw_body,
            request.headers,
            app.config["WEBHOOK_SECRET"],
            app.config["ALLOW_LEGACY_WEBHOOKS"],
        )
        if not valid:
            return jsonify(error=result), 401

        payment = result.get("payment", result)
        memo = payment.get("memo") or result.get("memo")
        amount = str(payment.get("amount", result.get("amount", "")))
        if not memo or not amount:
            return jsonify(error="INVALID_PAYLOAD"), 400

        with connect_db() as db:
            order = db.execute("SELECT * FROM orders WHERE memo = ?", (str(memo),)).fetchone()
            if order is None:
                return jsonify(error="order_not_found"), 404
            try:
                underpaid = Decimal(amount) < Decimal(order["amount"])
            except InvalidOperation:
                underpaid = True
            if underpaid:
                return jsonify(error="underpaid"), 422
            already_paid = order["status"] == "paid"
            if not already_paid:
                db.execute("UPDATE orders SET status = 'paid' WHERE id = ?", (order["id"],))
        return jsonify(status="paid", id=order["id"], idempotent=already_paid)

    return app

app = create_app()

if __name__ == "__main__":
    app.run(debug=True)
