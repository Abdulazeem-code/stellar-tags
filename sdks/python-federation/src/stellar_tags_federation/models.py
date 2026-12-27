"""Typed response models for the Stellar Tags federation client."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from .exceptions import InvalidResponseError


def _require_non_empty_str(data: Mapping[str, Any], field: str, context: str) -> str:
    value = data.get(field)
    if not isinstance(value, str) or not value.strip():
        raise InvalidResponseError(f"{context} response is missing required string field {field!r}")
    return value


def _optional_str(data: Mapping[str, Any], field: str, context: str) -> str | None:
    value = data.get(field)
    if value is None:
        return None
    if not isinstance(value, str):
        raise InvalidResponseError(f"{context} response field {field!r} must be a string or null")
    return value


@dataclass(frozen=True)
class FederationResult:
    """Result returned by ``GET /federation`` (SEP-0002)."""

    stellar_address: str
    account_id: str
    memo_type: str | None = None
    memo: str | None = None

    @classmethod
    def from_dict(cls, data: Mapping[str, Any]) -> FederationResult:
        """Parse and validate a federation JSON object."""
        return cls(
            stellar_address=_require_non_empty_str(data, "stellar_address", "Federation"),
            account_id=_require_non_empty_str(data, "account_id", "Federation"),
            memo_type=_optional_str(data, "memo_type", "Federation"),
            memo=_optional_str(data, "memo", "Federation"),
        )


@dataclass(frozen=True)
class AddressLookupResult:
    """Result returned by ``GET /lookup``."""

    username: str
    address: str

    @classmethod
    def from_dict(cls, data: Mapping[str, Any]) -> AddressLookupResult:
        """Parse and validate an address lookup JSON object."""
        return cls(
            username=_require_non_empty_str(data, "username", "Address lookup"),
            address=_require_non_empty_str(data, "address", "Address lookup"),
        )
