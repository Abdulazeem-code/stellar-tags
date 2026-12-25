"""Tests for tag resolution, reverse federation, and address lookup."""

from __future__ import annotations

import json
import socket
import threading
import urllib.parse
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest

from stellar_tags_federation import (
    AddressLookupResult,
    ApiError,
    FederationClient,
    FederationError,
    FederationResult,
    InvalidResponseError,
    NetworkError,
    NotFound,
    lookup_address,
    resolve_tag,
    reverse_federation,
)

SAMPLE_ADDRESS = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7"
SAMPLE_TAG = "alice*stellar-tags.onrender.com"

HandlerFunc = Callable[
    [BaseHTTPRequestHandler, urllib.parse.SplitResult, dict[str, list[str]]],
    None,
]


class _DaemonThreadingHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


@contextmanager
def _local_server(handler_fn: HandlerFunc) -> Iterator[str]:
    class RequestHandler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            parsed = urllib.parse.urlsplit(self.path)
            query = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
            handler_fn(self, parsed, query)

        def log_message(self, format: str, *args: Any) -> None:
            return

    server = _DaemonThreadingHTTPServer(("127.0.0.1", 0), RequestHandler)
    host, port = server.server_address[:2]
    thread = threading.Thread(
        target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True
    )
    thread.start()
    try:
        yield f"http://{host}:{port}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2.0)


def _send_json(handler: BaseHTTPRequestHandler, status: int, payload: object) -> None:
    body = json.dumps(payload).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json")
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)


def _send_bytes(
    handler: BaseHTTPRequestHandler,
    status: int,
    body: bytes,
    content_type: str = "application/json",
) -> None:
    handler.send_response(status)
    handler.send_header("Content-Type", content_type)
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)


def test_resolve_tag_success_with_memo() -> None:
    seen: dict[str, Any] = {}

    def handle(
        req: BaseHTTPRequestHandler,
        parsed: urllib.parse.SplitResult,
        query: dict[str, list[str]],
    ) -> None:
        seen["path"] = parsed.path
        seen["query"] = query
        _send_json(
            req,
            200,
            {
                "stellar_address": SAMPLE_TAG,
                "account_id": SAMPLE_ADDRESS,
                "memo_type": "text",
                "memo": "invoice-42",
            },
        )

    with _local_server(handle) as base_url:
        result = resolve_tag(SAMPLE_TAG, base_url=base_url)

    assert seen["path"] == "/federation"
    assert seen["query"] == {"q": [SAMPLE_TAG], "type": ["name"]}
    assert result == FederationResult(
        stellar_address=SAMPLE_TAG,
        account_id=SAMPLE_ADDRESS,
        memo_type="text",
        memo="invoice-42",
    )


def test_resolve_tag_success_without_memo_and_base_url_normalization() -> None:
    seen_paths: list[str] = []

    def handle(
        req: BaseHTTPRequestHandler,
        parsed: urllib.parse.SplitResult,
        query: dict[str, list[str]],
    ) -> None:
        seen_paths.append(parsed.path)
        _send_json(
            req,
            200,
            {
                "stellar_address": query["q"][0],
                "account_id": SAMPLE_ADDRESS,
            },
        )

    with _local_server(handle) as base_url:
        res_trailing = resolve_tag("bob+pay*example.com", base_url=f"{base_url}///")
        res_v1 = resolve_tag("bob*example.com", base_url=f"{base_url}/api/v1/")
        res_direct = resolve_tag("bob*example.com", base_url=f"{base_url}/federation/")

    assert seen_paths == ["/federation", "/api/v1/federation", "/federation"]
    assert res_trailing == FederationResult(
        stellar_address="bob+pay*example.com",
        account_id=SAMPLE_ADDRESS,
        memo_type=None,
        memo=None,
    )
    assert res_v1.account_id == SAMPLE_ADDRESS
    assert res_direct.account_id == SAMPLE_ADDRESS


def test_lookup_address_success() -> None:
    seen: dict[str, Any] = {}

    def handle(
        req: BaseHTTPRequestHandler,
        parsed: urllib.parse.SplitResult,
        query: dict[str, list[str]],
    ) -> None:
        seen["path"] = parsed.path
        seen["query"] = query
        _send_json(
            req,
            200,
            {
                "username": SAMPLE_TAG,
                "address": SAMPLE_ADDRESS,
            },
        )

    with _local_server(handle) as base_url:
        result = lookup_address(SAMPLE_ADDRESS, base_url=f"{base_url}/")

    assert seen["path"] == "/lookup"
    assert seen["query"] == {"address": [SAMPLE_ADDRESS]}
    assert result == AddressLookupResult(username=SAMPLE_TAG, address=SAMPLE_ADDRESS)


def test_reverse_federation_success() -> None:
    seen: dict[str, Any] = {}

    def handle(
        req: BaseHTTPRequestHandler,
        parsed: urllib.parse.SplitResult,
        query: dict[str, list[str]],
    ) -> None:
        seen["path"] = parsed.path
        seen["query"] = query
        _send_json(
            req,
            200,
            {
                "stellar_address": SAMPLE_TAG,
                "account_id": SAMPLE_ADDRESS,
            },
        )

    with _local_server(handle) as base_url:
        result = reverse_federation(SAMPLE_ADDRESS, base_url=base_url)

    assert seen["path"] == "/federation"
    assert seen["query"] == {"q": [SAMPLE_ADDRESS], "type": ["id"]}
    assert result == FederationResult(
        stellar_address=SAMPLE_TAG,
        account_id=SAMPLE_ADDRESS,
    )


def test_client_wrapper_methods() -> None:
    def handle(
        req: BaseHTTPRequestHandler,
        parsed: urllib.parse.SplitResult,
        query: dict[str, list[str]],
    ) -> None:
        if parsed.path == "/federation":
            _send_json(
                req,
                200,
                {"stellar_address": SAMPLE_TAG, "account_id": SAMPLE_ADDRESS},
            )
        elif parsed.path == "/lookup":
            _send_json(
                req,
                200,
                {"username": SAMPLE_TAG, "address": SAMPLE_ADDRESS},
            )
        else:
            _send_json(req, 404, {"error": {"code": "NOT_FOUND", "message": "Not found"}})

    with _local_server(handle) as base_url:
        client = FederationClient(base_url=f"{base_url}/", timeout=5)
        assert client.resolve_tag(SAMPLE_TAG).account_id == SAMPLE_ADDRESS
        assert client.reverse_federation(SAMPLE_ADDRESS).stellar_address == SAMPLE_TAG
        assert client.lookup_address(SAMPLE_ADDRESS).username == SAMPLE_TAG


def test_http_404_raises_not_found() -> None:
    def handle(
        req: BaseHTTPRequestHandler,
        _parsed: urllib.parse.SplitResult,
        _query: dict[str, list[str]],
    ) -> None:
        _send_json(
            req,
            404,
            {
                "success": False,
                "error": {"code": "NOT_FOUND", "message": "Name tag not found"},
                "correlation_id": "corr-404",
            },
        )

    with _local_server(handle) as base_url:
        with pytest.raises(NotFound) as exc_info:
            resolve_tag("missing*example.com", base_url=base_url)

    err = exc_info.value
    assert isinstance(err, ApiError)
    assert isinstance(err, FederationError)
    assert err.status_code == 404
    assert err.code == "NOT_FOUND"
    assert err.message == "Name tag not found"
    assert err.correlation_id == "corr-404"
    assert err.__cause__ is None


def test_http_404_sep2_detail_message() -> None:
    def handle(
        req: BaseHTTPRequestHandler,
        _parsed: urllib.parse.SplitResult,
        _query: dict[str, list[str]],
    ) -> None:
        _send_json(req, 404, {"detail": "Account not found"})

    with _local_server(handle) as base_url:
        with pytest.raises(NotFound) as exc_info:
            lookup_address(SAMPLE_ADDRESS, base_url=base_url)

    assert exc_info.value.status_code == 404
    assert exc_info.value.message == "Account not found"


@pytest.mark.parametrize(
    ("status_code", "error_code", "error_message"),
    [
        (500, "INTERNAL_ERROR", "Database lookup failed"),
        (503, "SERVICE_UNAVAILABLE", "Database unreachable"),
        (400, "INVALID_INPUT", "Invalid query parameter"),
    ],
)
def test_http_error_statuses_raise_api_error(
    status_code: int,
    error_code: str,
    error_message: str,
) -> None:
    def handle(
        req: BaseHTTPRequestHandler,
        _parsed: urllib.parse.SplitResult,
        _query: dict[str, list[str]],
    ) -> None:
        _send_json(
            req,
            status_code,
            {
                "success": False,
                "error": {"code": error_code, "message": error_message},
                "reference_id": "ref-999",
            },
        )

    with _local_server(handle) as base_url:
        with pytest.raises(ApiError) as exc_info:
            resolve_tag(SAMPLE_TAG, base_url=base_url)

    err = exc_info.value
    assert not isinstance(err, NotFound)
    assert err.status_code == status_code
    assert err.code == error_code
    assert err.message == error_message
    assert err.reference_id == "ref-999"
    assert err.__cause__ is None


def test_connection_failure_raises_network_error() -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        unused_port = sock.getsockname()[1]

    with pytest.raises(NetworkError) as exc_info:
        resolve_tag(SAMPLE_TAG, base_url=f"http://127.0.0.1:{unused_port}", timeout=2.0)

    assert isinstance(exc_info.value, FederationError)
    assert exc_info.value.__cause__ is None


def test_request_timeout_raises_network_error_without_hanging() -> None:
    release = threading.Event()
    started = threading.Event()

    def handle(
        req: BaseHTTPRequestHandler,
        _parsed: urllib.parse.SplitResult,
        _query: dict[str, list[str]],
    ) -> None:
        started.set()
        release.wait(timeout=5.0)
        try:
            _send_json(req, 200, {"stellar_address": SAMPLE_TAG, "account_id": SAMPLE_ADDRESS})
        except OSError:
            pass

    try:
        with _local_server(handle) as base_url:
            with pytest.raises(NetworkError) as exc_info:
                resolve_tag(SAMPLE_TAG, base_url=base_url, timeout=0.15)
            assert started.is_set()
            release.set()
    finally:
        release.set()

    assert "timed out" in str(exc_info.value).lower()
    assert exc_info.value.__cause__ is None


@pytest.mark.parametrize("raw_body", [b"not-json", b"", b'["not", "an", "object"]'])
def test_invalid_json_raises_invalid_response_error(raw_body: bytes) -> None:
    def handle(
        req: BaseHTTPRequestHandler,
        _parsed: urllib.parse.SplitResult,
        _query: dict[str, list[str]],
    ) -> None:
        _send_bytes(req, 200, raw_body)

    with _local_server(handle) as base_url:
        with pytest.raises(InvalidResponseError) as exc_info:
            resolve_tag(SAMPLE_TAG, base_url=base_url)

    assert isinstance(exc_info.value, FederationError)
    assert exc_info.value.__cause__ is None


@pytest.mark.parametrize(
    "payload",
    [
        {"stellar_address": SAMPLE_TAG},
        {"account_id": SAMPLE_ADDRESS},
        {"stellar_address": SAMPLE_TAG, "account_id": SAMPLE_ADDRESS, "memo": 12345},
    ],
)
def test_federation_missing_or_invalid_fields_raises_invalid_response_error(
    payload: dict[str, Any],
) -> None:
    def handle(
        req: BaseHTTPRequestHandler,
        _parsed: urllib.parse.SplitResult,
        _query: dict[str, list[str]],
    ) -> None:
        _send_json(req, 200, payload)

    with _local_server(handle) as base_url:
        with pytest.raises(InvalidResponseError):
            resolve_tag(SAMPLE_TAG, base_url=base_url)


@pytest.mark.parametrize(
    "payload",
    [
        {"username": SAMPLE_TAG},
        {"address": SAMPLE_ADDRESS},
        {"username": "", "address": SAMPLE_ADDRESS},
    ],
)
def test_lookup_missing_required_fields_raises_invalid_response_error(
    payload: dict[str, Any],
) -> None:
    def handle(
        req: BaseHTTPRequestHandler,
        _parsed: urllib.parse.SplitResult,
        _query: dict[str, list[str]],
    ) -> None:
        _send_json(req, 200, payload)

    with _local_server(handle) as base_url:
        with pytest.raises(InvalidResponseError):
            lookup_address(SAMPLE_ADDRESS, base_url=base_url)


def test_input_validation() -> None:
    with pytest.raises(ValueError):
        resolve_tag("   ")
    with pytest.raises(ValueError):
        lookup_address("")
    with pytest.raises(ValueError):
        reverse_federation("")
    with pytest.raises(ValueError):
        resolve_tag(SAMPLE_TAG, base_url="ftp://example.com")
    with pytest.raises(ValueError):
        resolve_tag(SAMPLE_TAG, base_url="https://example.com?foo=bar")
    with pytest.raises(ValueError):
        resolve_tag(SAMPLE_TAG, timeout=0)
    with pytest.raises(ValueError):
        resolve_tag(SAMPLE_TAG, timeout=-1)
