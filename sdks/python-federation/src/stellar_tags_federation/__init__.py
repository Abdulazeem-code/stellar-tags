"""Python client for Stellar Tags federation (SEP-0002), lookup, and stellar.toml discovery."""

from .client import (
    DEFAULT_BASE_URL,
    DEFAULT_TIMEOUT,
    FederationClient,
    lookup_address,
    resolve_tag,
    reverse_federation,
)
from .exceptions import (
    ApiError,
    FederationError,
    InvalidResponseError,
    NetworkError,
    NotFound,
)
from .models import AddressLookupResult, FederationResult
from .toml_discovery import discover_federation_server

__all__ = [
    "DEFAULT_BASE_URL",
    "DEFAULT_TIMEOUT",
    "AddressLookupResult",
    "ApiError",
    "FederationClient",
    "FederationError",
    "FederationResult",
    "InvalidResponseError",
    "NetworkError",
    "NotFound",
    "discover_federation_server",
    "lookup_address",
    "resolve_tag",
    "reverse_federation",
]
