"""Exceptions for the Stellar Tags federation client."""

from __future__ import annotations

import json
from collections.abc import Mapping
from http import HTTPStatus
from typing import Any


class FederationError(Exception):
    """Base exception for all errors raised by ``stellar_tags_federation``."""


class ApiError(FederationError):
    """Raised when a federation or lookup endpoint returns a non-2xx HTTP status."""

    def __init__(
        self,
        status_code: int,
        message: str,
        *,
        code: str | None = None,
        details: tuple[dict[str, Any], ...] = (),
        correlation_id: str | None = None,
        reference_id: str | None = None,
    ) -> None:
        self.status_code = status_code
        self.message = message
        self.code = code
        self.details = details
        self.correlation_id = correlation_id
        self.reference_id = reference_id

        if code:
            formatted = f"HTTP {status_code} ({code}): {message}"
        else:
            formatted = f"HTTP {status_code}: {message}"
        super().__init__(formatted)


class NotFound(ApiError):
    """Raised when a tag, account address, or ``stellar.toml`` is not found (HTTP 404)."""

    def __init__(
        self,
        message: str = "Not Found",
        *,
        status_code: int = 404,
        code: str | None = "NOT_FOUND",
        details: tuple[dict[str, Any], ...] = (),
        correlation_id: str | None = None,
        reference_id: str | None = None,
    ) -> None:
        super().__init__(
            status_code=status_code,
            message=message,
            code=code,
            details=details,
            correlation_id=correlation_id,
            reference_id=reference_id,
        )


class NetworkError(FederationError):
    """Raised on connection failures, DNS/TLS errors, or request timeouts."""


class InvalidResponseError(FederationError):
    """Raised when a 2xx response contains invalid JSON, invalid TOML, or missing fields."""


def _parse_details(value: object) -> tuple[dict[str, Any], ...]:
    if not isinstance(value, list):
        return ()
    parsed: list[dict[str, Any]] = []
    for item in value:
        if isinstance(item, Mapping):
            parsed.append({str(k): v for k, v in item.items()})
    return tuple(parsed)


def _status_phrase(status_code: int) -> str:
    try:
        return HTTPStatus(status_code).phrase
    except ValueError:
        return f"Unexpected HTTP status {status_code}"


def parse_api_error(status_code: int, body: bytes) -> ApiError:
    """Build a ``NotFound`` (404) or ``ApiError`` from an HTTP error response body."""
    code: str | None = None
    message = ""
    details: tuple[dict[str, Any], ...] = ()
    correlation_id: str | None = None
    reference_id: str | None = None

    decoded: object = None
    if body:
        try:
            decoded = json.loads(body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            decoded = None

    if isinstance(decoded, Mapping):
        raw_correlation = decoded.get("correlation_id")
        if isinstance(raw_correlation, str) and raw_correlation.strip():
            correlation_id = raw_correlation.strip()

        raw_reference = decoded.get("reference_id")
        if isinstance(raw_reference, str) and raw_reference.strip():
            reference_id = raw_reference.strip()

        raw_error = decoded.get("error")
        if isinstance(raw_error, Mapping):
            raw_code = raw_error.get("code")
            if isinstance(raw_code, str) and raw_code.strip():
                code = raw_code.strip()
            raw_message = raw_error.get("message")
            if isinstance(raw_message, str) and raw_message.strip():
                message = raw_message.strip()
            details = _parse_details(raw_error.get("details"))
        elif isinstance(raw_error, str) and raw_error.strip():
            message = raw_error.strip()
        else:
            raw_detail = decoded.get("detail")
            if isinstance(raw_detail, str) and raw_detail.strip():
                message = raw_detail.strip()
            elif isinstance(decoded.get("message"), str) and str(decoded["message"]).strip():
                message = str(decoded["message"]).strip()
            else:
                schema_errors = decoded.get("errors")
                if isinstance(schema_errors, list) and schema_errors:
                    details = _parse_details(schema_errors)
                    if details:
                        first_msg = details[0].get("message")
                        if isinstance(first_msg, str) and first_msg.strip():
                            message = first_msg.strip()

    if not message:
        message = _status_phrase(status_code)

    if status_code == 404:
        return NotFound(
            message=message,
            status_code=status_code,
            code=code or "NOT_FOUND",
            details=details,
            correlation_id=correlation_id,
            reference_id=reference_id,
        )

    return ApiError(
        status_code=status_code,
        message=message,
        code=code,
        details=details,
        correlation_id=correlation_id,
        reference_id=reference_id,
    )
