"""Tests for SEP-0001 stellar.toml federation server discovery."""

from __future__ import annotations

import socket
import sys
import threading
import urllib.parse
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest

from stellar_tags_federation import (
    ApiError,
    FederationError,
    InvalidResponseError,
    NetworkError,
    NotFound,
    discover_federation_server,
)
from stellar_tags_federation.toml_discovery import (
    _parse_federation_server_fallback,
    parse_federation_server,
)

HandlerFunc = Callable[[BaseHTTPRequestHandler, urllib.parse.SplitResult], None]


class _DaemonThreadingHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


@contextmanager
def _local_server(handler_fn: HandlerFunc) -> Iterator[str]:
    class RequestHandler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            parsed = urllib.parse.urlsplit(self.path)
            handler_fn(self, parsed)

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


def _send_text(handler: BaseHTTPRequestHandler, status: int, text: str) -> None:
    body = text.encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "text/plain; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)


def test_discover_federation_server_success() -> None:
    seen_paths: list[str] = []

    def handle(req: BaseHTTPRequestHandler, parsed: urllib.parse.SplitResult) -> None:
        seen_paths.append(parsed.path)
        _send_text(
            req,
            200,
            '# Stellar TOML\nFEDERATION_SERVER = "https://stellar-tags.onrender.com/federation/"\n',
        )

    with _local_server(handle) as origin:
        discovered = discover_federation_server(origin)

    assert seen_paths == ["/.well-known/stellar.toml"]
    assert discovered == "https://stellar-tags.onrender.com/federation"


def test_discover_federation_server_missing_toml_404() -> None:
    def handle(req: BaseHTTPRequestHandler, _parsed: urllib.parse.SplitResult) -> None:
        _send_text(req, 404, "Not Found")

    with _local_server(handle) as origin:
        with pytest.raises(NotFound) as exc_info:
            discover_federation_server(origin)

    assert exc_info.value.status_code == 404


def test_discover_federation_server_http_500() -> None:
    def handle(req: BaseHTTPRequestHandler, _parsed: urllib.parse.SplitResult) -> None:
        _send_text(req, 500, "Internal Server Error")

    with _local_server(handle) as origin:
        with pytest.raises(ApiError) as exc_info:
            discover_federation_server(origin)

    assert exc_info.value.status_code == 500


def test_discover_federation_server_missing_key() -> None:
    def handle(req: BaseHTTPRequestHandler, _parsed: urllib.parse.SplitResult) -> None:
        _send_text(req, 200, 'NETWORK_PASSPHRASE = "Test SDF Network ; September 2015"\n')

    with _local_server(handle) as origin:
        with pytest.raises(InvalidResponseError):
            discover_federation_server(origin)


def test_discover_federation_server_invalid_toml() -> None:
    def handle(req: BaseHTTPRequestHandler, _parsed: urllib.parse.SplitResult) -> None:
        _send_text(req, 200, 'FEDERATION_SERVER = "https://unterminated.example.com\n')

    with _local_server(handle) as origin:
        with pytest.raises(InvalidResponseError):
            discover_federation_server(origin)


def test_discover_federation_server_invalid_url() -> None:
    def handle(req: BaseHTTPRequestHandler, _parsed: urllib.parse.SplitResult) -> None:
        _send_text(req, 200, 'FEDERATION_SERVER = "ftp://invalid.example.com/federation"\n')

    with _local_server(handle) as origin:
        with pytest.raises(InvalidResponseError):
            discover_federation_server(origin)


def test_discover_federation_server_network_failure() -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        unused_port = sock.getsockname()[1]

    with pytest.raises(NetworkError) as exc_info:
        discover_federation_server(f"http://127.0.0.1:{unused_port}", timeout=2.0)

    assert isinstance(exc_info.value, FederationError)
    assert exc_info.value.__cause__ is None


def test_discover_federation_server_timeout_does_not_hang() -> None:
    release = threading.Event()
    started = threading.Event()

    def handle(req: BaseHTTPRequestHandler, _parsed: urllib.parse.SplitResult) -> None:
        started.set()
        release.wait(timeout=5.0)
        try:
            _send_text(req, 200, 'FEDERATION_SERVER = "https://example.com/federation"\n')
        except OSError:
            pass

    try:
        with _local_server(handle) as origin:
            with pytest.raises(NetworkError) as exc_info:
                discover_federation_server(origin, timeout=0.15)
            assert started.is_set()
            release.set()
    finally:
        release.set()

    assert "timed out" in str(exc_info.value).lower()


def test_discover_federation_server_rejects_bad_domain() -> None:
    with pytest.raises(ValueError):
        discover_federation_server("")
    with pytest.raises(ValueError):
        discover_federation_server("example.com/extra/path")
    with pytest.raises(ValueError):
        discover_federation_server("ftp://example.com")
    with pytest.raises(ValueError):
        discover_federation_server("example.com", timeout=0)


@pytest.mark.parametrize(
    ("toml_text", "expected"),
    [
        (
            'FEDERATION_SERVER="https://stellar-tags.onrender.com/federation"',
            "https://stellar-tags.onrender.com/federation",
        ),
        (
            "\ufeff  # leading comment\n"
            '  FEDERATION_SERVER  =  "https://example.com/federation/"  # inline comment\n'
            "\n[DOCUMENTATION]\nORG_NAME = 'Example'\n",
            "https://example.com/federation",
        ),
        (
            "FEDERATION_SERVER = 'https://literal.example.com/api/v1/federation' # single quotes\n",
            "https://literal.example.com/api/v1/federation",
        ),
        (
            '"FEDERATION_SERVER" = "https://quoted-key.example.com/federation"\n',
            "https://quoted-key.example.com/federation",
        ),
        (
            'FEDERATION_SERVER = "https://escaped.example.com/\\u0066ederation"\n',
            "https://escaped.example.com/federation",
        ),
    ],
)
def test_py39_fallback_parser_valid_cases(toml_text: str, expected: str) -> None:
    assert _parse_federation_server_fallback(toml_text) == expected


@pytest.mark.parametrize(
    "toml_text",
    [
        "",
        '# FEDERATION_SERVER = "https://commented.example.com/federation"\n',
        '[CURRENCIES]\nFEDERATION_SERVER = "https://nested.example.com/federation"\n',
        "FEDERATION_SERVER = https://unquoted.example.com/federation\n",
        "FEDERATION_SERVER = 12345\n",
        'FEDERATION_SERVER = ""\n',
        'FEDERATION_SERVER = "not-a-url"\n',
        'FEDERATION_SERVER = "ftp://example.com/federation"\n',
        'FEDERATION_SERVER = "https://example.com/federation?bad=1"\n',
        'FEDERATION_SERVER = "https://unterminated.example.com\n',
        "FEDERATION_SERVER = 'https://unterminated.example.com\n",
        'FEDERATION_SERVER = "https://example.com/federation" trailing_junk\n',
        (
            'FEDERATION_SERVER = "https://one.example.com/federation"\n'
            'FEDERATION_SERVER = "https://two.example.com/federation"\n'
        ),
    ],
)
def test_py39_fallback_parser_invalid_cases(toml_text: str) -> None:
    with pytest.raises(InvalidResponseError):
        _parse_federation_server_fallback(toml_text)


def test_parse_federation_server_uses_fallback_on_py39(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sys, "version_info", (3, 9, 18, "final", 0))
    toml_text = "FEDERATION_SERVER = 'https://py39.example.com/federation' # comment\n"
    assert parse_federation_server(toml_text) == "https://py39.example.com/federation"

    with pytest.raises(InvalidResponseError):
        parse_federation_server('[DOCUMENTATION]\nFEDERATION_SERVER = "https://nested.example.com"')
