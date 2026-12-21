"""HTTP client for the Stellar Tags payment requests API."""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections.abc import Mapping
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Any

from .errors import (
    APIError,
    InvalidResponseError,
    NetworkError,
    ValidationError,
    parse_api_error,
)
from .signing import signing_message
from .types import Amount, CreateResponse, PaymentRequest, Signer

DEFAULT_BASE_URL = "https://stellar-tags.onrender.com/api/v1"
DEFAULT_TIMEOUT_SECONDS = 30.0
MAX_ERROR_BODY_BYTES = 1 << 20
MAX_IDEMPOTENCY_KEY_LENGTH = 128
MAX_DECIMALS = 7
_AMOUNT_PATTERN = re.compile(r"^\d+(?:\.\d+)?$")


def default_base_url() -> str:
    """Return ``STELLAR_TAGS_API_URL`` when set, otherwise the testnet deployment."""
    configured = os.environ.get("STELLAR_TAGS_API_URL", "").strip()
    return configured.rstrip("/") if configured else DEFAULT_BASE_URL


def normalize_amount(amount: Amount) -> str:
    """Validate an amount and return its decimal string form.

    ``amount`` must be a positive ``Decimal`` or string with at most 7 decimal
    places (Stellar stroop precision).
    """
    if isinstance(amount, Decimal):
        value = amount
        rendered = format(value, "f")
    elif isinstance(amount, str):
        rendered = amount.strip()
        if not _AMOUNT_PATTERN.fullmatch(rendered):
            raise ValidationError(
                "amount must be a positive decimal string with at most 7 decimal places"
            )
        try:
            value = Decimal(rendered)
        except InvalidOperation as exc:
            raise ValidationError(
                "amount must be a positive decimal string with at most 7 decimal places"
            ) from exc
    else:
        raise ValidationError("amount must be a Decimal or string")

    if not value.is_finite() or value <= 0:
        raise ValidationError("amount must be a positive decimal with at most 7 decimal places")
    exponent = value.as_tuple().exponent
    if isinstance(exponent, int) and exponent < -MAX_DECIMALS:
        raise ValidationError("amount must have at most 7 decimal places")
    return rendered


def _normalize_expires_at(expires_at: datetime | str | None) -> str | None:
    if expires_at is None:
        return None
    if isinstance(expires_at, datetime):
        value = expires_at
        if value.tzinfo is None or value.utcoffset() is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    text = expires_at.strip()
    if not text:
        raise ValidationError("expires_at must not be empty")
    return text


def _require_tag(tag: str) -> str:
    trimmed = tag.strip()
    if not trimmed:
        raise ValidationError("tag is required")
    return trimmed


def _require_id(request_id: str) -> str:
    trimmed = request_id.strip()
    if not trimmed:
        raise ValidationError("request_id is required")
    return trimmed


def _call_signer(signer: Signer, message: str) -> tuple[str, str]:
    result = signer(message)
    if not isinstance(result, tuple) or len(result) != 2:
        raise ValidationError("signer must return a (signature_b64, address) tuple")
    signature, address = result
    if not isinstance(signature, str) or not signature.strip():
        raise ValidationError("signer returned an empty signature")
    if not isinstance(address, str):
        raise ValidationError("signer returned a non-string address")
    return signature, address


def _as_mapping(value: object) -> dict[str, Any] | None:
    if isinstance(value, Mapping):
        return {str(key): entry for key, entry in value.items()}
    return None


class PaymentRequestsClient:
    """Client for creating, reading, and cancelling Stellar Tags payment requests."""

    def __init__(
        self,
        base_url: str | None = None,
        *,
        timeout: float = DEFAULT_TIMEOUT_SECONDS,
    ) -> None:
        configured = (base_url if base_url is not None else default_base_url()).strip().rstrip("/")
        if not configured:
            raise ValueError("base_url must not be empty")
        self.base_url = configured
        self.timeout = timeout

    def create_payment_request(
        self,
        tag: str,
        amount: Amount,
        signer: Signer,
        *,
        asset: str = "XLM",
        memo: str | None = None,
        memo_type: str | None = None,
        description: str | None = None,
        expires_at: datetime | str | None = None,
        idempotency_key: str | None = None,
    ) -> CreateResponse:
        """Create a pending payment request via ``POST /payment-requests``."""
        normalized_tag = _require_tag(tag)
        normalized_amount = normalize_amount(amount)
        normalized_asset = asset.strip() or "XLM"
        normalized_expires_at = _normalize_expires_at(expires_at)

        key = idempotency_key.strip() if idempotency_key is not None else ""
        if not key:
            key = str(uuid.uuid4())
        if len(key) > MAX_IDEMPOTENCY_KEY_LENGTH:
            raise ValidationError("idempotency_key must be at most 128 characters")

        signature, address = _call_signer(signer, signing_message(normalized_tag))

        payload: dict[str, Any] = {
            "tag": normalized_tag,
            "amount": normalized_amount,
            "asset": normalized_asset,
        }
        if memo:
            payload["memo"] = memo
        if memo_type:
            payload["memoType"] = memo_type
        if description:
            payload["description"] = description
        if normalized_expires_at:
            payload["expiresAt"] = normalized_expires_at

        headers = {
            "Idempotency-Key": key,
            "X-Stellar-Signature": signature,
        }
        if address:
            headers["X-Stellar-Signer"] = address

        response = self._send("POST", "/payment-requests", payload=payload, headers=headers)
        return CreateResponse.from_dict(response)

    def get_payment_request(self, request_id: str) -> PaymentRequest:
        """Fetch one payment request via ``GET /payment-requests/:id``."""
        normalized_id = _require_id(request_id)
        path = f"/payment-requests/{urllib.parse.quote(normalized_id, safe='')}"
        return self._extract_request(self._send("GET", path))

    def cancel_payment_request(
        self,
        request_id: str,
        signer: Signer,
        *,
        tag: str | None = None,
    ) -> PaymentRequest:
        """Cancel a pending payment request via ``POST /payment-requests/:id/cancel``.

        When ``tag`` is omitted, the request is fetched first to resolve its tag
        before signing ``payment-request:<lowercase-tag>``.
        """
        normalized_id = _require_id(request_id)
        request_tag = tag.strip() if tag is not None else ""
        if not request_tag:
            request_tag = self.get_payment_request(normalized_id).tag
        signature, address = _call_signer(signer, signing_message(request_tag))
        headers = {"X-Stellar-Signature": signature}
        if address:
            headers["X-Stellar-Signer"] = address
        path = f"/payment-requests/{urllib.parse.quote(normalized_id, safe='')}/cancel"
        return self._extract_request(self._send("POST", path, headers=headers))

    def _extract_request(self, response: Mapping[str, Any]) -> PaymentRequest:
        data = _as_mapping(response.get("data"))
        if data is None:
            raise InvalidResponseError("API response is missing data")
        return PaymentRequest.from_dict(data)

    def _send(
        self,
        method: str,
        path: str,
        *,
        payload: Mapping[str, Any] | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> dict[str, Any]:
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        request = urllib.request.Request(self.base_url + path, data=data, method=method)
        request.add_header("Accept", "application/json")
        if data is not None:
            request.add_header("Content-Type", "application/json")
        for name, value in (headers or {}).items():
            request.add_header(name, value)

        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                raw = response.read(MAX_ERROR_BODY_BYTES)
                status = response.status
        except urllib.error.HTTPError as exc:
            try:
                raw = exc.read(MAX_ERROR_BODY_BYTES)
            finally:
                exc.close()
            raise parse_api_error(exc.code, raw) from None
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise NetworkError(f"request to {self.base_url} failed: {exc}") from exc

        if status < 200 or status >= 300:
            raise parse_api_error(status, raw)
        if not raw:
            raise InvalidResponseError("API returned an empty response body")
        try:
            decoded: object = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise InvalidResponseError("API returned invalid JSON") from exc
        envelope = _as_mapping(decoded)
        if envelope is None:
            raise InvalidResponseError("API returned a non-object JSON response")
        return envelope


def create_payment_request(
    tag: str,
    amount: Amount,
    signer: Signer,
    *,
    asset: str = "XLM",
    memo: str | None = None,
    memo_type: str | None = None,
    description: str | None = None,
    expires_at: datetime | str | None = None,
    idempotency_key: str | None = None,
    base_url: str | None = None,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
) -> CreateResponse:
    """Create a payment request against ``STELLAR_TAGS_API_URL`` or the default API."""
    return PaymentRequestsClient(base_url, timeout=timeout).create_payment_request(
        tag,
        amount,
        signer,
        asset=asset,
        memo=memo,
        memo_type=memo_type,
        description=description,
        expires_at=expires_at,
        idempotency_key=idempotency_key,
    )


def get_payment_request(
    request_id: str,
    *,
    base_url: str | None = None,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
) -> PaymentRequest:
    """Fetch a payment request against ``STELLAR_TAGS_API_URL`` or the default API."""
    return PaymentRequestsClient(base_url, timeout=timeout).get_payment_request(request_id)


def cancel_payment_request(
    request_id: str,
    signer: Signer,
    *,
    tag: str | None = None,
    base_url: str | None = None,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
) -> PaymentRequest:
    """Cancel a payment request against ``STELLAR_TAGS_API_URL`` or the default API."""
    return PaymentRequestsClient(base_url, timeout=timeout).cancel_payment_request(
        request_id,
        signer,
        tag=tag,
    )


__all__ = [
    "APIError",
    "DEFAULT_BASE_URL",
    "DEFAULT_TIMEOUT_SECONDS",
    "PaymentRequestsClient",
    "cancel_payment_request",
    "create_payment_request",
    "default_base_url",
    "get_payment_request",
    "normalize_amount",
]
