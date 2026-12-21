from __future__ import annotations

import json
import threading
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable

import pytest

from stellar_tags_payment_requests import (
    ERROR_CLASS_BY_CODE,
    ConflictError,
    NotFoundError,
    PaymentRequestsClient,
    ValidationError,
    cancel_payment_request,
    create_payment_request,
    get_payment_request,
    normalize_amount,
)
from stellar_tags_payment_requests.errors import APIError

TEST_ADDRESS = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7"
TEST_SIGNATURE = "c2lnbmF0dXJlLWJ5dGVz"

# (method, path, headers with lowercase names, raw body)
RecordedRequest = tuple[str, str, dict[str, str], bytes]
# (status, headers, raw body)
Response = tuple[int, dict[str, str], bytes]
Responder = Callable[[RecordedRequest], Response]


class _Server(ThreadingHTTPServer):
    requests: list[RecordedRequest]
    responder: Responder


class _Handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802
        self._handle()

    def do_POST(self) -> None:  # noqa: N802
        self._handle()

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return

    def _handle(self) -> None:
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length) if length else b""
        headers = {key.lower(): value for key, value in self.headers.items()}
        request = (self.command, self.path, headers, body)
        server = self.server
        assert isinstance(server, _Server)
        server.requests.append(request)
        status, response_headers, response_body = server.responder(request)
        self.send_response(status)
        for key, value in response_headers.items():
            self.send_header(key, value)
        self.send_header("Content-Length", str(len(response_body)))
        self.end_headers()
        self.wfile.write(response_body)


def start_server(responder: Responder) -> tuple[_Server, str]:
    server = _Server(("127.0.0.1", 0), _Handler)
    server.requests = []
    server.responder = responder
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    host, port = server.server_address[:2]
    return server, f"http://{host}:{port}"


@pytest.fixture
def server_factory() -> Any:
    servers: list[_Server] = []

    def factory(responder: Responder) -> tuple[_Server, str]:
        server, url = start_server(responder)
        servers.append(server)
        return server, url

    yield factory
    for server in servers:
        server.shutdown()
        server.server_close()


def json_response(status: int, payload: dict[str, Any]) -> Response:
    return status, {"Content-Type": "application/json"}, json.dumps(payload).encode("utf-8")


def payment_request_json(**overrides: Any) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": "pr-123",
        "tag": "alice*stellartags.xyz",
        "destination": TEST_ADDRESS,
        "amount": "25.1250000",
        "asset": "XLM",
        "memoType": "text",
        "memo": "invoice-42",
        "description": "Order #42",
        "status": "pending",
        "expiresAt": "2026-12-25T12:00:00.000Z",
        "paidAt": None,
        "transactionHash": None,
        "createdAt": "2026-12-24T12:00:00.000Z",
    }
    data.update(overrides)
    return data


def fake_signer(calls: list[str] | None = None) -> Callable[[str], tuple[str, str]]:
    def sign(message: str) -> tuple[str, str]:
        if calls is not None:
            calls.append(message)
        return TEST_SIGNATURE, TEST_ADDRESS

    return sign


def test_create_asserts_exact_headers_and_body(server_factory: Any) -> None:
    server, url = server_factory(
        lambda request: json_response(
            201,
            {
                "ok": True,
                "data": payment_request_json(),
                "link": "https://stellar-tags.onrender.com/pay/alice?requestId=pr-123",
                "sep7": "web+stellar:pay?destination=" + TEST_ADDRESS,
            },
        )
    )
    signed: list[str] = []
    client = PaymentRequestsClient(url)
    expires = datetime(2026, 12, 25, 12, 0, 0, tzinfo=timezone.utc)

    result = client.create_payment_request(
        "Alice*StellarTags.xyz",
        "25.1250000",
        fake_signer(signed),
        asset="XLM",
        memo="invoice-42",
        memo_type="text",
        description="Order #42",
        expires_at=expires,
        idempotency_key="inv-42-idem",
    )

    assert len(server.requests) == 1
    method, path, headers, body = server.requests[0]
    assert method == "POST"
    assert path == "/payment-requests"
    assert headers["content-type"] == "application/json"
    assert headers["accept"] == "application/json"
    assert headers["idempotency-key"] == "inv-42-idem"
    assert headers["x-stellar-signature"] == TEST_SIGNATURE
    assert headers["x-stellar-signer"] == TEST_ADDRESS
    assert json.loads(body) == {
        "tag": "Alice*StellarTags.xyz",
        "amount": "25.1250000",
        "asset": "XLM",
        "memo": "invoice-42",
        "memoType": "text",
        "description": "Order #42",
        "expiresAt": "2026-12-25T12:00:00Z",
    }
    assert signed == ["payment-request:alice*stellartags.xyz"]
    assert result.ok is True
    assert result.data.id == "pr-123"
    assert result.data.status == "pending"
    assert result.data.description == "Order #42"
    assert result.link.endswith("requestId=pr-123")
    assert result.sep7.startswith("web+stellar:pay?")


def test_create_auto_generates_random_idempotency_key(server_factory: Any) -> None:
    server, url = server_factory(
        lambda request: json_response(
            201, {"ok": True, "data": payment_request_json(), "link": "", "sep7": ""}
        )
    )
    client = PaymentRequestsClient(url)

    client.create_payment_request("alice", Decimal("10"), fake_signer())
    client.create_payment_request("alice", Decimal("10"), fake_signer())

    keys = [request[2]["idempotency-key"] for request in server.requests]
    assert len(keys) == 2
    assert keys[0] != keys[1]
    for key in keys:
        parsed = uuid.UUID(key)
        assert parsed.version == 4


def test_amount_validation_accepts_decimal_and_string() -> None:
    assert normalize_amount(Decimal("25")) == "25"
    assert normalize_amount(Decimal("25.1250000")) == "25.1250000"
    assert normalize_amount("25.1250000") == "25.1250000"
    for invalid in ("0", "-1", "1.12345678", "abc", "1e5", "NaN", ""):
        with pytest.raises(ValidationError):
            normalize_amount(invalid)
    with pytest.raises(ValidationError):
        normalize_amount(Decimal("0"))
    with pytest.raises(ValidationError):
        normalize_amount(Decimal("1.12345678"))
    with pytest.raises(ValidationError):
        normalize_amount(1.5)  # type: ignore[arg-type]


def test_create_rejects_invalid_input_before_calling_server(server_factory: Any) -> None:
    server, url = server_factory(lambda request: json_response(201, {"ok": True, "data": {}}))
    client = PaymentRequestsClient(url)

    with pytest.raises(ValidationError):
        client.create_payment_request("alice", "1.12345678", fake_signer())
    with pytest.raises(ValidationError):
        client.create_payment_request("", "5", fake_signer())
    assert server.requests == []


def test_get_payment_request_parses_paid_response(server_factory: Any) -> None:
    server, url = server_factory(
        lambda request: json_response(
            200,
            {
                "ok": True,
                "data": payment_request_json(
                    id="pr-paid-1",
                    status="paid",
                    paidAt="2026-12-24T12:05:00.000Z",
                    transactionHash="3389e9f0abc123",
                    description=None,
                ),
            },
        )
    )

    result = get_payment_request("pr-paid-1", base_url=url)

    method, path, headers, body = server.requests[0]
    assert method == "GET"
    assert path == "/payment-requests/pr-paid-1"
    assert headers["accept"] == "application/json"
    assert body == b""
    assert result.id == "pr-paid-1"
    assert result.status == "paid"
    assert result.paid_at == datetime(2026, 12, 24, 12, 5, 0, tzinfo=timezone.utc)
    assert result.transaction_hash == "3389e9f0abc123"


def test_cancel_fetches_tag_signs_and_cancels(server_factory: Any) -> None:
    def responder(request: RecordedRequest) -> Response:
        method, path, _, _ = request
        if method == "GET" and path == "/payment-requests/pr-99":
            return json_response(200, {"ok": True, "data": payment_request_json(id="pr-99")})
        if method == "POST" and path == "/payment-requests/pr-99/cancel":
            return json_response(
                200, {"ok": True, "data": payment_request_json(id="pr-99", status="cancelled")}
            )
        raise AssertionError(f"unexpected request: {method} {path}")

    server, url = server_factory(responder)
    signed: list[str] = []

    result = cancel_payment_request("pr-99", fake_signer(signed), base_url=url)

    assert [(request[0], request[1]) for request in server.requests] == [
        ("GET", "/payment-requests/pr-99"),
        ("POST", "/payment-requests/pr-99/cancel"),
    ]
    cancel_headers = server.requests[1][2]
    assert cancel_headers["x-stellar-signature"] == TEST_SIGNATURE
    assert cancel_headers["x-stellar-signer"] == TEST_ADDRESS
    assert signed == ["payment-request:alice*stellartags.xyz"]
    assert result.status == "cancelled"


def test_module_level_create_payment_request_uses_base_url(server_factory: Any) -> None:
    server, url = server_factory(
        lambda request: json_response(
            201, {"ok": True, "data": payment_request_json(), "link": "", "sep7": ""}
        )
    )

    result = create_payment_request("alice", "5", fake_signer(), base_url=url)

    assert len(server.requests) == 1
    assert result.data.id == "pr-123"


def test_cancel_with_known_tag_skips_get(server_factory: Any) -> None:
    server, url = server_factory(
        lambda request: json_response(
            200, {"ok": True, "data": payment_request_json(status="cancelled")}
        )
    )
    client = PaymentRequestsClient(url)

    result = client.cancel_payment_request("pr-99", fake_signer(), tag="Alice*StellarTags.xyz")

    assert len(server.requests) == 1
    assert server.requests[0][0] == "POST"
    assert result.status == "cancelled"


ERROR_CASES = [
    ("INVALID_INPUT", 400, "Invalid input"),
    ("UNAUTHENTICATED", 401, "Signature verification failed"),
    ("FORBIDDEN", 403, "Forbidden"),
    ("NOT_FOUND", 404, "Payment request not found"),
    ("METHOD_NOT_ALLOWED", 405, "Method not allowed"),
    ("CONFLICT", 409, "Cannot cancel a paid payment request"),
    ("PAYLOAD_TOO_LARGE", 413, "Payload too large"),
    ("UNSUPPORTED_MEDIA_TYPE", 415, "Unsupported media type"),
    ("VALIDATION_FAILED", 422, "Invalid request body"),
    ("RATE_LIMITED", 429, "Too many requests"),
    ("INTERNAL_ERROR", 500, "Internal server error"),
    ("UPSTREAM_ERROR", 502, "Upstream error"),
    ("SERVICE_UNAVAILABLE", 503, "Service unavailable"),
]


@pytest.mark.parametrize(("code", "status", "message"), ERROR_CASES)
def test_maps_every_api_error_code(
    server_factory: Any, code: str, status: int, message: str
) -> None:
    _, url = server_factory(
        lambda request: json_response(
            status,
            {
                "success": False,
                "error": {
                    "code": code,
                    "message": message,
                    "details": [{"field": "amount", "message": "amount is invalid"}],
                },
                "correlation_id": "corr-1",
            },
        )
    )
    client = PaymentRequestsClient(url)

    with pytest.raises(ERROR_CLASS_BY_CODE[code]) as exc_info:
        client.get_payment_request("pr-1")

    error = exc_info.value
    assert isinstance(error, APIError)
    assert error.status_code == status
    assert error.code == code
    assert error.message == message
    assert error.details == ({"field": "amount", "message": "amount is invalid"},)
    assert error.correlation_id == "corr-1"


def test_maps_validation_errors_array_and_non_json_errors(server_factory: Any) -> None:
    def responder(request: RecordedRequest) -> Response:
        if request[1] == "/payment-requests/bad":
            return json_response(
                422,
                {"success": False, "errors": [{"field": "memo", "message": "memo too long"}]},
            )
        return 502, {"Content-Type": "text/html"}, b"<html>Bad Gateway</html>"

    _, url = server_factory(responder)
    client = PaymentRequestsClient(url)

    with pytest.raises(APIError) as validation:
        client.get_payment_request("bad")
    assert validation.value.code == "VALIDATION_FAILED"
    assert validation.value.message == "memo too long"
    assert validation.value.details == ({"field": "memo", "message": "memo too long"},)

    with pytest.raises(APIError) as gateway:
        client.get_payment_request("gateway")
    assert gateway.value.status_code == 502
    assert gateway.value.code == "UPSTREAM_ERROR"
    assert gateway.value.message == "Bad Gateway"


def test_maps_conflict_and_not_found_subclasses(server_factory: Any) -> None:
    for code, status, error_class in (
        ("CONFLICT", 409, ConflictError),
        ("NOT_FOUND", 404, NotFoundError),
    ):
        _, url = server_factory(
            lambda request, code=code, status=status: json_response(
                status, {"success": False, "error": {"code": code, "message": code}}
            )
        )
        with pytest.raises(error_class):
            PaymentRequestsClient(url).cancel_payment_request("pr-1", fake_signer())
