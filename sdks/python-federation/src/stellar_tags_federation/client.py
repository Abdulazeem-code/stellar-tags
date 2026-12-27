"""Synchronous standard-library client for Stellar Tags federation and lookup APIs."""

from __future__ import annotations

import http.client
import json
import socket
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Mapping
from typing import Any

from .exceptions import InvalidResponseError, NetworkError, parse_api_error
from .models import AddressLookupResult, FederationResult
from .toml_discovery import discover_federation_server

DEFAULT_BASE_URL: str = "https://stellar-tags.onrender.com"
DEFAULT_TIMEOUT: float = 10.0
MAX_RESPONSE_BYTES: int = 1 << 20  # 1 MiB


def _validate_timeout(timeout: float) -> float:
    if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or timeout <= 0:
        raise ValueError("timeout must be a positive number")
    return float(timeout)


def _require_non_empty_arg(value: str, name: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{name} must not be empty")
    return cleaned


def _build_endpoint_url(base_url: str, endpoint_path: str, params: Mapping[str, str]) -> str:
    cleaned_base = base_url.strip()
    if not cleaned_base:
        raise ValueError("base_url must not be empty")

    parts = urllib.parse.urlsplit(cleaned_base)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise ValueError(f"Invalid base_url: {base_url!r}")
    if parts.query or parts.fragment:
        raise ValueError(f"base_url must not contain query or fragment: {base_url!r}")

    normalized_base_path = parts.path.rstrip("/")
    normalized_endpoint = "/" + endpoint_path.lstrip("/")

    if normalized_base_path.endswith(normalized_endpoint):
        full_path = normalized_base_path
    else:
        full_path = f"{normalized_base_path}{normalized_endpoint}"

    query = urllib.parse.urlencode(params)
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, full_path, query, ""))


def _is_timeout_error(exc: BaseException) -> bool:
    if isinstance(exc, (socket.timeout, TimeoutError)):
        return True
    if isinstance(exc, urllib.error.URLError):
        return isinstance(exc.reason, (socket.timeout, TimeoutError))
    return False


def _get_json(url: str, timeout: float) -> dict[str, Any]:
    validated_timeout = _validate_timeout(timeout)
    request = urllib.request.Request(url, method="GET")
    request.add_header("Accept", "application/json")

    try:
        with urllib.request.urlopen(request, timeout=validated_timeout) as response:
            raw = response.read(MAX_RESPONSE_BYTES + 1)
            status = response.status
    except urllib.error.HTTPError as exc:
        try:
            raw_error = exc.read(MAX_RESPONSE_BYTES)
        finally:
            exc.close()
        raise parse_api_error(exc.code, raw_error) from None
    except (
        urllib.error.URLError,
        socket.timeout,
        TimeoutError,
        http.client.HTTPException,
        OSError,
    ) as exc:
        if _is_timeout_error(exc):
            raise NetworkError(f"Request to {url} timed out after {validated_timeout}s") from None
        reason = getattr(exc, "reason", exc)
        raise NetworkError(f"Request to {url} failed: {reason}") from None

    if status < 200 or status >= 300:
        raise parse_api_error(status, raw[:MAX_RESPONSE_BYTES])

    if len(raw) > MAX_RESPONSE_BYTES:
        raise InvalidResponseError("API response exceeded maximum size limit")

    if not raw:
        raise InvalidResponseError("API returned an empty response body")

    try:
        decoded: object = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise InvalidResponseError("API returned invalid JSON") from None

    if not isinstance(decoded, Mapping):
        raise InvalidResponseError("API returned a non-object JSON response")

    return {str(k): v for k, v in decoded.items()}


def resolve_tag(
    tag: str,
    base_url: str = DEFAULT_BASE_URL,
    timeout: float = DEFAULT_TIMEOUT,
) -> FederationResult:
    """Resolve a Stellar Tag (``name*domain``) via ``GET /federation?q=<tag>&type=name``."""
    normalized_tag = _require_non_empty_arg(tag, "tag")
    url = _build_endpoint_url(base_url, "/federation", {"q": normalized_tag, "type": "name"})
    payload = _get_json(url, timeout=timeout)
    return FederationResult.from_dict(payload)


def reverse_federation(
    account_id: str,
    base_url: str = DEFAULT_BASE_URL,
    timeout: float = DEFAULT_TIMEOUT,
) -> FederationResult:
    """Resolve a Stellar account ID (``G...``) via ``GET /federation?q=<id>&type=id``."""
    normalized_id = _require_non_empty_arg(account_id, "account_id")
    url = _build_endpoint_url(base_url, "/federation", {"q": normalized_id, "type": "id"})
    payload = _get_json(url, timeout=timeout)
    return FederationResult.from_dict(payload)


def lookup_address(
    address: str,
    base_url: str = DEFAULT_BASE_URL,
    timeout: float = DEFAULT_TIMEOUT,
) -> AddressLookupResult:
    """Look up the primary Stellar Tag for an account via ``GET /lookup?address=<G...>``."""
    normalized_address = _require_non_empty_arg(address, "address")
    url = _build_endpoint_url(base_url, "/lookup", {"address": normalized_address})
    payload = _get_json(url, timeout=timeout)
    return AddressLookupResult.from_dict(payload)


class FederationClient:
    """Configurable synchronous client for Stellar Tags federation endpoints."""

    def __init__(
        self,
        base_url: str = DEFAULT_BASE_URL,
        *,
        timeout: float = DEFAULT_TIMEOUT,
    ) -> None:
        cleaned = base_url.strip()
        if not cleaned:
            raise ValueError("base_url must not be empty")
        parts = urllib.parse.urlsplit(cleaned)
        if parts.scheme not in ("http", "https") or not parts.netloc:
            raise ValueError(f"Invalid base_url: {base_url!r}")
        if parts.query or parts.fragment:
            raise ValueError(f"base_url must not contain query or fragment: {base_url!r}")

        self.base_url = cleaned.rstrip("/")
        self.timeout = _validate_timeout(timeout)

    def resolve_tag(self, tag: str) -> FederationResult:
        """Resolve a Stellar Tag (``name*domain``)."""
        return resolve_tag(tag, base_url=self.base_url, timeout=self.timeout)

    def reverse_federation(self, account_id: str) -> FederationResult:
        """Perform a reverse SEP-0002 federation lookup for a Stellar account ID."""
        return reverse_federation(account_id, base_url=self.base_url, timeout=self.timeout)

    def lookup_address(self, address: str) -> AddressLookupResult:
        """Look up the primary Stellar Tag registered to a Stellar account ID."""
        return lookup_address(address, base_url=self.base_url, timeout=self.timeout)

    def discover_federation_server(self, domain: str) -> str:
        """Discover ``FEDERATION_SERVER`` from ``domain``'s ``stellar.toml``."""
        return discover_federation_server(domain, timeout=self.timeout)
