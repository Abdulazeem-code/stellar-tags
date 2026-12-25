"""SEP-0001 ``stellar.toml`` federation server discovery."""

from __future__ import annotations

import http.client
import socket
import sys
import urllib.error
import urllib.parse
import urllib.request

from .exceptions import InvalidResponseError, NetworkError, parse_api_error

DEFAULT_TIMEOUT: float = 10.0
MAX_TOML_BYTES: int = 1 << 20  # 1 MiB
_WELL_KNOWN_PATH = "/.well-known/stellar.toml"
_ACCEPT_TOML = "text/plain, application/toml, */*"

_BASIC_ESCAPES: dict[str, str] = {
    "b": "\b",
    "t": "\t",
    "n": "\n",
    "f": "\f",
    "r": "\r",
    '"': '"',
    "\\": "\\",
}


def _validate_timeout(timeout: float) -> float:
    if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or timeout <= 0:
        raise ValueError("timeout must be a positive number")
    return float(timeout)


def _build_stellar_toml_url(domain: str) -> str:
    cleaned = domain.strip()
    if not cleaned:
        raise ValueError("domain must not be empty")
    if any(ch.isspace() for ch in cleaned):
        raise ValueError("domain must not contain whitespace")

    if "://" in cleaned:
        candidate = cleaned
    else:
        candidate = f"https://{cleaned}"

    parts = urllib.parse.urlsplit(candidate)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise ValueError(f"Invalid domain: {domain!r}")
    if parts.query or parts.fragment:
        raise ValueError(f"Domain must not include query or fragment: {domain!r}")
    if parts.path not in ("", "/"):
        raise ValueError(f"Domain must not include a path: {domain!r}")

    return f"{parts.scheme}://{parts.netloc}{_WELL_KNOWN_PATH}"


def _validate_federation_server_url(value: object) -> str:
    if not isinstance(value, str):
        raise InvalidResponseError("FEDERATION_SERVER in stellar.toml must be a string")

    cleaned = value.strip()
    if not cleaned:
        raise InvalidResponseError("FEDERATION_SERVER in stellar.toml must not be empty")
    if any(ch.isspace() for ch in cleaned):
        raise InvalidResponseError("FEDERATION_SERVER in stellar.toml must not contain whitespace")

    parts = urllib.parse.urlsplit(cleaned)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise InvalidResponseError(
            f"FEDERATION_SERVER in stellar.toml is not a valid HTTP(S) URL: {cleaned!r}"
        )
    if parts.query or parts.fragment:
        raise InvalidResponseError(
            f"FEDERATION_SERVER in stellar.toml must not contain a query or fragment: {cleaned!r}"
        )

    return cleaned.rstrip("/")


def _parse_basic_string(raw: str) -> str:
    """Parse a single-line TOML basic string starting at index 0 (opening ``"``)."""
    out: list[str] = []
    i = 1
    length = len(raw)

    while i < length:
        ch = raw[i]
        if ch == '"':
            trailing = raw[i + 1 :].strip()
            if trailing and not trailing.startswith("#"):
                raise InvalidResponseError(
                    "Invalid stellar.toml: unexpected trailing content after FEDERATION_SERVER"
                )
            return "".join(out)

        if ch == "\\":
            i += 1
            if i >= length:
                raise InvalidResponseError(
                    "Invalid stellar.toml: unterminated escape in FEDERATION_SERVER"
                )
            esc = raw[i]
            if esc in _BASIC_ESCAPES:
                out.append(_BASIC_ESCAPES[esc])
                i += 1
            elif esc == "u":
                hex_digits = raw[i + 1 : i + 5]
                if len(hex_digits) != 4:
                    raise InvalidResponseError(
                        "Invalid stellar.toml: invalid \\u escape in FEDERATION_SERVER"
                    )
                try:
                    out.append(chr(int(hex_digits, 16)))
                except ValueError:
                    raise InvalidResponseError(
                        "Invalid stellar.toml: invalid \\u escape in FEDERATION_SERVER"
                    ) from None
                i += 5
            elif esc == "U":
                hex_digits = raw[i + 1 : i + 9]
                if len(hex_digits) != 8:
                    raise InvalidResponseError(
                        "Invalid stellar.toml: invalid \\U escape in FEDERATION_SERVER"
                    )
                try:
                    out.append(chr(int(hex_digits, 16)))
                except ValueError:
                    raise InvalidResponseError(
                        "Invalid stellar.toml: invalid \\U escape in FEDERATION_SERVER"
                    ) from None
                i += 9
            else:
                raise InvalidResponseError(
                    f"Invalid stellar.toml: unsupported escape \\{esc} in FEDERATION_SERVER"
                )
            continue

        if ord(ch) < 0x20 and ch != "\t":
            raise InvalidResponseError(
                "Invalid stellar.toml: unescaped control character in FEDERATION_SERVER"
            )
        out.append(ch)
        i += 1

    raise InvalidResponseError("Invalid stellar.toml: unterminated string in FEDERATION_SERVER")


def _parse_literal_string(raw: str) -> str:
    """Parse a single-line TOML literal string starting at index 0 (opening ``'``)."""
    end = raw.find("'", 1)
    if end == -1:
        raise InvalidResponseError("Invalid stellar.toml: unterminated string in FEDERATION_SERVER")

    value = raw[1:end]
    for ch in value:
        if ord(ch) < 0x20 and ch != "\t":
            raise InvalidResponseError(
                "Invalid stellar.toml: control character in literal FEDERATION_SERVER string"
            )

    trailing = raw[end + 1 :].strip()
    if trailing and not trailing.startswith("#"):
        raise InvalidResponseError(
            "Invalid stellar.toml: unexpected trailing content after FEDERATION_SERVER"
        )
    return value


def _parse_federation_server_fallback(toml_text: str) -> str:
    """Minimal Python 3.9/3.10 fallback parser for top-level ``FEDERATION_SERVER``."""
    text = toml_text.lstrip("\ufeff")
    found_value: str | None = None

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        # Stop at the first TOML table or array-of-tables header;
        # FEDERATION_SERVER is a top-level key in SEP-0001.
        if line.startswith("["):
            break

        if "=" not in line:
            continue

        key_part, value_part = line.split("=", 1)
        key = key_part.strip()
        if key in ('"FEDERATION_SERVER"', "'FEDERATION_SERVER'"):
            key = "FEDERATION_SERVER"
        if key != "FEDERATION_SERVER":
            continue

        if found_value is not None:
            raise InvalidResponseError("Invalid stellar.toml: duplicate FEDERATION_SERVER key")

        rhs = value_part.strip()
        if not rhs:
            raise InvalidResponseError("Invalid stellar.toml: missing value for FEDERATION_SERVER")

        if rhs.startswith('"""') or rhs.startswith("'''"):
            quote = rhs[:3]
            end_idx = rhs.find(quote, 3)
            if end_idx == -1:
                raise InvalidResponseError(
                    "Invalid stellar.toml: unterminated multiline FEDERATION_SERVER string"
                )
            trailing = rhs[end_idx + 3 :].strip()
            if trailing and not trailing.startswith("#"):
                raise InvalidResponseError(
                    "Invalid stellar.toml: unexpected trailing content after FEDERATION_SERVER"
                )
            found_value = rhs[3:end_idx]
        elif rhs.startswith('"'):
            found_value = _parse_basic_string(rhs)
        elif rhs.startswith("'"):
            found_value = _parse_literal_string(rhs)
        else:
            raise InvalidResponseError(
                "Invalid stellar.toml: FEDERATION_SERVER must be a quoted string"
            )

    if found_value is None:
        raise InvalidResponseError("stellar.toml does not define FEDERATION_SERVER")

    return _validate_federation_server_url(found_value)


if sys.version_info >= (3, 11):
    import tomllib

    def _parse_with_tomllib(toml_text: str) -> str:
        text = toml_text.lstrip("\ufeff")
        try:
            data = tomllib.loads(text)
        except tomllib.TOMLDecodeError as exc:
            raise InvalidResponseError(f"Invalid stellar.toml: {exc}") from None

        if "FEDERATION_SERVER" not in data:
            raise InvalidResponseError("stellar.toml does not define FEDERATION_SERVER")

        return _validate_federation_server_url(data["FEDERATION_SERVER"])


def parse_federation_server(toml_text: str) -> str:
    """Extract and validate ``FEDERATION_SERVER`` from ``stellar.toml`` text.

    Uses the standard library ``tomllib`` on Python 3.11+ and a built-in fallback
    parser on Python 3.9 and 3.10.
    """
    if sys.version_info >= (3, 11):
        return _parse_with_tomllib(toml_text)
    return _parse_federation_server_fallback(toml_text)


def _is_timeout_error(exc: BaseException) -> bool:
    if isinstance(exc, (socket.timeout, TimeoutError)):
        return True
    if isinstance(exc, urllib.error.URLError):
        return isinstance(exc.reason, (socket.timeout, TimeoutError))
    return False


def discover_federation_server(domain: str, timeout: float = DEFAULT_TIMEOUT) -> str:
    """Discover a domain's ``FEDERATION_SERVER`` from ``/.well-known/stellar.toml``.

    Parameters
    ----------
    domain:
        Bare domain name (e.g. ``"stellar-tags.onrender.com"``), which is fetched
        over HTTPS, or an explicit ``http://`` / ``https://`` origin.
    timeout:
        Request timeout in seconds (must be positive).
    """
    validated_timeout = _validate_timeout(timeout)
    url = _build_stellar_toml_url(domain)
    request = urllib.request.Request(url, method="GET")
    request.add_header("Accept", _ACCEPT_TOML)

    try:
        with urllib.request.urlopen(request, timeout=validated_timeout) as response:
            raw = response.read(MAX_TOML_BYTES + 1)
            status = response.status
    except urllib.error.HTTPError as exc:
        try:
            raw_error = exc.read(MAX_TOML_BYTES)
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
            raise NetworkError(f"Timed out fetching {url} after {validated_timeout}s") from None
        reason = getattr(exc, "reason", exc)
        raise NetworkError(f"Failed to fetch {url}: {reason}") from None

    if status < 200 or status >= 300:
        raise parse_api_error(status, raw[:MAX_TOML_BYTES])

    if len(raw) > MAX_TOML_BYTES:
        raise InvalidResponseError("stellar.toml response exceeded maximum size limit")

    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        raise InvalidResponseError("stellar.toml response is not valid UTF-8") from None

    return parse_federation_server(text)
