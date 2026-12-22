"""SEP-53 message signing helpers for Stellar Tags payment requests."""

from __future__ import annotations

import base64
import hashlib

from .types import Signer

SEP53_PREFIX = b"Stellar Signed Message:\n"


def signing_message(tag: str) -> str:
    """Return the canonical message signed for payment request operations."""
    return f"payment-request:{tag.strip().lower()}"


def sep53_hash(message: str) -> bytes:
    """Return the SEP-53 SHA-256 digest of ``message``."""
    return hashlib.sha256(SEP53_PREFIX + message.encode("utf-8")).digest()


def keypair_signer(secret: str) -> Signer:
    """Build a signer from a Stellar secret seed using the optional stellar-sdk extra.

    The returned callable takes the ownership message, signs the SEP-53 hash
    with the keypair's Ed25519 key, and returns ``(signature_b64, address)``.
    """
    try:
        from stellar_sdk import Keypair
    except ImportError as exc:  # pragma: no cover - exercised only without the extra
        raise ImportError(
            "stellar-sdk is required for keypair_signer; install it with "
            '`pip install "stellar-tags-payment-requests[signing]"`'
        ) from exc

    keypair = Keypair.from_secret(secret.strip())
    address = str(keypair.public_key)

    def sign(message: str) -> tuple[str, str]:
        signature = keypair.sign(sep53_hash(message))
        return base64.b64encode(bytes(signature)).decode("ascii"), address

    return sign
