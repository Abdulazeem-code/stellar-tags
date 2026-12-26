"""Error types for the Stellar Tags payment requests client."""

from __future__ import annotations

import json
from collections.abc import Mapping
from http import HTTPStatus
from typing import Any


class StellarTagsError(Exception):
    """Base class for all errors raised by this package."""


class ValidationError(StellarTagsError, ValueError):
    """Raised when a request parameter fails client-side validation."""


class NetworkError(StellarTagsError):
    """Raised when the HTTP request fails before a response is received."""


class InvalidResponseError(StellarTagsError):
    """Raised when the API response is not valid JSON or has an unexpected shape."""


class APIError(StellarTagsError):
    """A non-2xx HTTP error response returned by the Stellar Tags API."""

    def __init__(
        self,
        *,
        status_code: int,
        code: str,
        message: str,
        details: tuple[dict[str, Any], ...] = (),
        correlation_id: str | None = None,
        reference_id: str | None = None,
        raw_body: bytes = b"",
    ) -> None:
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details
        self.correlation_id = correlation_id
        self.reference_id = reference_id
        self.raw_body = raw_body
        if code:
            text = f"Stellar Tags API error {status_code} ({code}): {message}"
        else:
            text = f"Stellar Tags API error {status_code}: {message}"
        super().__init__(text)


class InvalidInputError(APIError):
    """HTTP 400: malformed query, JSON, or a rejected value."""


class UnauthenticatedError(APIError):
    """HTTP 401: missing or failed signature verification."""


class ForbiddenError(APIError):
    """HTTP 403: reserved name or blocked address."""


class NotFoundError(APIError):
    """HTTP 404: no such tag, address, route, or payment request."""


class MethodNotAllowedError(APIError):
    """HTTP 405: wrong verb on a known path."""


class ConflictError(APIError):
    """HTTP 409: duplicate memo, username, or conflicting state."""


class PayloadTooLargeError(APIError):
    """HTTP 413: request body is too large."""


class UnsupportedMediaTypeError(APIError):
    """HTTP 415: non-JSON body on a JSON endpoint."""


class ValidationFailedError(APIError):
    """HTTP 422: body failed its schema."""


class RateLimitedError(APIError):
    """HTTP 429: rate limit exhausted."""


class InternalServerError(APIError):
    """HTTP 500: unhandled failure on the server."""


class UpstreamError(APIError):
    """HTTP 502: Horizon or another upstream failed."""


class ServiceUnavailableError(APIError):
    """HTTP 503: database or Redis unreachable, or request timeout."""


ERROR_CLASS_BY_CODE: dict[str, type[APIError]] = {
    "INVALID_INPUT": InvalidInputError,
    "UNAUTHENTICATED": UnauthenticatedError,
    "FORBIDDEN": ForbiddenError,
    "NOT_FOUND": NotFoundError,
    "METHOD_NOT_ALLOWED": MethodNotAllowedError,
    "CONFLICT": ConflictError,
    "PAYLOAD_TOO_LARGE": PayloadTooLargeError,
    "UNSUPPORTED_MEDIA_TYPE": UnsupportedMediaTypeError,
    "VALIDATION_FAILED": ValidationFailedError,
    "RATE_LIMITED": RateLimitedError,
    "INTERNAL_ERROR": InternalServerError,
    "UPSTREAM_ERROR": UpstreamError,
    "SERVICE_UNAVAILABLE": ServiceUnavailableError,
}

_STATUS_FALLBACK_CODES: dict[int, str] = {
    400: "INVALID_INPUT",
    401: "UNAUTHENTICATED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED",
    409: "CONFLICT",
    413: "PAYLOAD_TOO_LARGE",
    415: "UNSUPPORTED_MEDIA_TYPE",
    422: "VALIDATION_FAILED",
    429: "RATE_LIMITED",
    500: "INTERNAL_ERROR",
    502: "UPSTREAM_ERROR",
    503: "SERVICE_UNAVAILABLE",
}


def _parse_details(value: object) -> tuple[dict[str, Any], ...]:
    if not isinstance(value, list):
        return ()
    parsed: list[dict[str, Any]] = []
    for item in value:
        if isinstance(item, Mapping):
            parsed.append({str(key): entry for key, entry in item.items()})
    return tuple(parsed)


def _status_phrase(status_code: int) -> str:
    try:
        return HTTPStatus(status_code).phrase
    except ValueError:
        return "unexpected HTTP status"


def parse_api_error(status_code: int, body: bytes) -> APIError:
    """Convert an error response body into the matching ``APIError`` subclass."""
    code = ""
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
        envelope: dict[str, Any] = {str(key): value for key, value in decoded.items()}
        raw_correlation = envelope.get("correlation_id")
        if isinstance(raw_correlation, str):
            correlation_id = raw_correlation
        raw_reference = envelope.get("reference_id")
        if isinstance(raw_reference, str):
            reference_id = raw_reference

        raw_error = envelope.get("error")
        if isinstance(raw_error, Mapping):
            error_body: dict[str, Any] = {str(key): value for key, value in raw_error.items()}
            raw_code = error_body.get("code")
            if isinstance(raw_code, str):
                code = raw_code
            raw_message = error_body.get("message")
            if isinstance(raw_message, str):
                message = raw_message
            details = _parse_details(error_body.get("details"))
        else:
            schema_errors = envelope.get("errors")
            if isinstance(schema_errors, list) and schema_errors:
                details = _parse_details(schema_errors)
                if details:
                    first_message = details[0].get("message")
                    if isinstance(first_message, str):
                        message = first_message
                if status_code == 422:
                    code = "VALIDATION_FAILED"
                elif status_code == 400:
                    code = "INVALID_INPUT"

    if not code:
        code = _STATUS_FALLBACK_CODES.get(
            status_code, "INTERNAL_ERROR" if status_code >= 500 else "HTTP_ERROR"
        )
    if not message:
        message = _status_phrase(status_code)

    error_class = ERROR_CLASS_BY_CODE.get(code, APIError)
    return error_class(
        status_code=status_code,
        code=code,
        message=message,
        details=details,
        correlation_id=correlation_id,
        reference_id=reference_id,
        raw_body=body,
    )
