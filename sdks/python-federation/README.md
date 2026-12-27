# stellar-tags-federation

Minimal, standard-library Python client for resolving Stellar Tags and SEP-0002
federation addresses, looking up primary tags by Stellar account ID, and
discovering `FEDERATION_SERVER` endpoints from `/.well-known/stellar.toml`
(SEP-0001).

## Supported Python Versions

- Python 3.9+
- Zero runtime dependencies (uses `urllib.request`, `urllib.parse`, `json`, and
  `tomllib` on Python 3.11+ with a built-in top-level TOML fallback parser on
  Python 3.9 and 3.10).

## Installation

From this directory (`sdks/python-federation/`):

```bash
python -m pip install .
```

For local development with tests, type checking, and linting:

```bash
python -m pip install -e ".[dev]"
```

Optional environment variable placeholders for local configuration examples are
provided in `.env.example`.

## Usage

### Tag Resolution (SEP-0002)

Resolve a Stellar Tag (`name*domain`) via `GET /federation?q=<tag>&type=name`:

```python
from stellar_tags_federation import resolve_tag

result = resolve_tag("alice*stellar-tags.onrender.com")
print(result.stellar_address)  # alice*stellar-tags.onrender.com
print(result.account_id)  # G...
print(result.memo_type)  # Optional: "text", "id", "hash", or None
print(result.memo)  # Optional memo string or None
```

You can also perform a reverse SEP-0002 lookup (`GET /federation?q=<G...>&type=id`):

```python
from stellar_tags_federation import reverse_federation

result = reverse_federation("GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7")
print(result.stellar_address)
```

### Address Lookup

Look up the primary Stellar Tag registered to a Stellar account ID via
`GET /lookup?address=<G...>`:

```python
from stellar_tags_federation import lookup_address

lookup = lookup_address("GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7")
print(lookup.username)  # alice*stellar-tags.onrender.com
print(lookup.address)  # GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7
```

### Federation Server Discovery (`stellar.toml`)

Fetch `https://<domain>/.well-known/stellar.toml` and read `FEDERATION_SERVER`:

```python
from stellar_tags_federation import discover_federation_server, resolve_tag

federation_server = discover_federation_server("stellar-tags.onrender.com")
result = resolve_tag("alice*stellar-tags.onrender.com", base_url=federation_server)
print(result.account_id)
```

`base_url` accepts either a service root (e.g. `https://stellar-tags.onrender.com`,
`https://stellar-tags.onrender.com/api/v1`) or a discovered `/federation` URL
without duplicating path segments or slashes.

### Configurable Client & Timeouts

Every top-level helper accepts `timeout` (in seconds, default `10`) and
`base_url` (default `https://stellar-tags.onrender.com`):

```python
from stellar_tags_federation import FederationClient, resolve_tag

result = resolve_tag(
    "alice*stellar-tags.onrender.com",
    base_url="https://stellar-tags.onrender.com/api/v1",
    timeout=5,
)

client = FederationClient(
    base_url="https://stellar-tags.onrender.com",
    timeout=5,
)
lookup = client.lookup_address(result.account_id)
```

### Exception Handling

All SDK errors inherit from `FederationError`:

- `NotFound` (subclass of `ApiError`): HTTP `404` when a tag, address, or
  `stellar.toml` does not exist.
- `ApiError`: Any other non-2xx HTTP status (including `5xx` responses),
  preserving `status_code`, `message`, optional `code`, `details`,
  `correlation_id`, and `reference_id`.
- `NetworkError`: Connection failures, DNS/TLS errors, and socket timeouts.
- `InvalidResponseError`: Invalid JSON, missing required fields, malformed
  `stellar.toml`, missing `FEDERATION_SERVER`, or invalid `FEDERATION_SERVER`
  URL.

```python
from stellar_tags_federation import (
    ApiError,
    FederationError,
    InvalidResponseError,
    NetworkError,
    NotFound,
    resolve_tag,
)

try:
    result = resolve_tag("unknown*stellar-tags.onrender.com", timeout=5)
except NotFound as exc:
    print(f"Tag not found ({exc.status_code}): {exc.message}")
except ApiError as exc:
    print(f"Server error ({exc.status_code}): {exc.message}")
except NetworkError as exc:
    print(f"Network failure or timeout: {exc}")
except InvalidResponseError as exc:
    print(f"Malformed server response: {exc}")
except FederationError as exc:
    print(f"Federation error: {exc}")
```

## Testing

All tests run against a local standard-library `ThreadingHTTPServer` and do not
make external network requests:

```bash
python -m pytest -q
```

## Development and Linting

From `sdks/python-federation/`:

```bash
python -m pip install -e ".[dev]"
python -m pytest -q
python -m mypy --strict src/stellar_tags_federation
python -m ruff check .
python -m ruff format --check .
```
