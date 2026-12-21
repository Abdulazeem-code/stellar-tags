"""Data types for the Stellar Tags payment requests client."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, TypeAlias

from .errors import InvalidResponseError

MemoType: TypeAlias = str
Status: TypeAlias = str
Amount: TypeAlias = Decimal | str
Signer: TypeAlias = Callable[[str], "tuple[str, str]"]


def _as_str(value: object) -> str:
    if isinstance(value, str):
        return value
    if value is None:
        return ""
    return str(value)


def _as_optional_str(value: object) -> str | None:
    return value if isinstance(value, str) else None


def parse_datetime(value: object) -> datetime | None:
    """Parse an ISO 8601 timestamp from the API into a UTC datetime."""
    if not isinstance(value, str) or not value.strip():
        return None
    normalized = value.strip()
    if normalized.endswith(("Z", "z")):
        normalized = normalized[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(normalized)
    except ValueError:
        return None
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


@dataclass(frozen=True)
class PaymentRequest:
    """A Stellar Tags payment request returned by the API."""

    id: str
    tag: str
    destination: str
    amount: str
    asset: str
    memo_type: str
    memo: str
    description: str | None
    status: Status
    expires_at: datetime | None
    paid_at: datetime | None
    transaction_hash: str | None
    created_at: datetime | None

    @classmethod
    def from_dict(cls, data: Mapping[str, Any]) -> PaymentRequest:
        request_id = data.get("id")
        if not isinstance(request_id, str) or not request_id:
            raise InvalidResponseError("payment request response is missing id")
        return cls(
            id=request_id,
            tag=_as_str(data.get("tag")),
            destination=_as_str(data.get("destination")),
            amount=_as_str(data.get("amount")),
            asset=_as_str(data.get("asset")),
            memo_type=_as_str(data.get("memoType")),
            memo=_as_str(data.get("memo")),
            description=_as_optional_str(data.get("description")),
            status=_as_str(data.get("status")),
            expires_at=parse_datetime(data.get("expiresAt")),
            paid_at=parse_datetime(data.get("paidAt")),
            transaction_hash=_as_optional_str(data.get("transactionHash")),
            created_at=parse_datetime(data.get("createdAt")),
        )


@dataclass(frozen=True)
class CreateResponse:
    """The payload returned by ``POST /payment-requests``."""

    ok: bool
    data: PaymentRequest
    link: str
    sep7: str

    @classmethod
    def from_dict(cls, response: Mapping[str, Any]) -> CreateResponse:
        raw_data = response.get("data")
        if not isinstance(raw_data, Mapping):
            raise InvalidResponseError("create payment request response is missing data")
        data = {str(key): value for key, value in raw_data.items()}
        raw_ok = response.get("ok")
        return cls(
            ok=raw_ok if isinstance(raw_ok, bool) else True,
            data=PaymentRequest.from_dict(data),
            link=_as_str(response.get("link")),
            sep7=_as_str(response.get("sep7")),
        )
