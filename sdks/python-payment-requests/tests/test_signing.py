from __future__ import annotations

import base64
import hashlib

import pytest
from stellar_sdk import Keypair
from stellar_sdk.exceptions import BadSignatureError

from stellar_tags_payment_requests import keypair_signer, sep53_hash, signing_message


def test_signing_message_is_lowercase_with_prefix() -> None:
    assert signing_message("  Alice*StellarTags.xyz ") == "payment-request:alice*stellartags.xyz"


def test_keypair_signer_signs_sep53_hash_with_real_keypair() -> None:
    keypair = Keypair.random()
    signer = keypair_signer(keypair.secret)
    message = signing_message("Alice*StellarTags.xyz")

    signature_b64, address = signer(message)
    signature = base64.b64decode(signature_b64)

    assert address == keypair.public_key
    assert len(signature) == 64
    digest = hashlib.sha256(b"Stellar Signed Message:\n" + message.encode("utf-8")).digest()
    assert digest == sep53_hash(message)
    # stellar-sdk raises BadSignatureError when verification fails.
    keypair.verify(digest, signature)

    other = Keypair.random()
    with pytest.raises(BadSignatureError):
        other.verify(digest, signature)
