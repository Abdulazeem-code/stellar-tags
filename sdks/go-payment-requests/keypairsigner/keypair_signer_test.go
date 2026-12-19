package keypairsigner

import (
	"crypto/sha256"
	"encoding/base64"
	"testing"

	"github.com/stellar/go/keypair"
)

// Compile-time check that *KeypairSigner satisfies the paymentrequests.Signer contract.
var _ interface {
	Sign(message string) (signatureB64, address string, err error)
} = (*KeypairSigner)(nil)

func TestKeypairSigner_VerifiesOverSEP53Hash(t *testing.T) {
	kp, err := keypair.Random()
	if err != nil {
		t.Fatalf("keypair.Random: %v", err)
	}

	signer, err := NewFromSecret(kp.Seed())
	if err != nil {
		t.Fatalf("NewFromSecret: %v", err)
	}

	const message = "payment-request:alice*stellartags.xyz"
	sigB64, addr, err := signer.Sign(message)
	if err != nil {
		t.Fatalf("Sign: %v", err)
	}

	if addr != kp.Address() {
		t.Fatalf("address = %q, want %q", addr, kp.Address())
	}

	sigBytes, err := base64.StdEncoding.DecodeString(sigB64)
	if err != nil {
		t.Fatalf("base64 decode signature: %v", err)
	}

	// Independently compute SEP-53 hash: sha256("Stellar Signed Message:\n" + message).
	expectedHash := sha256.Sum256(append([]byte("Stellar Signed Message:\n"), []byte(message)...))

	pub, err := keypair.ParseAddress(addr)
	if err != nil {
		t.Fatalf("keypair.ParseAddress: %v", err)
	}
	if err := pub.Verify(expectedHash[:], sigBytes); err != nil {
		t.Fatalf("signature did not verify over SEP-53 hash: %v", err)
	}

	// Tampered message must fail verification.
	otherHash := sha256.Sum256(append([]byte("Stellar Signed Message:\n"), []byte("payment-request:bob*stellartags.xyz")...))
	if err := pub.Verify(otherHash[:], sigBytes); err == nil {
		t.Fatalf("expected verification failure for different message, got nil")
	}

	// Different keypair must fail verification.
	otherKP, err := keypair.Random()
	if err != nil {
		t.Fatalf("keypair.Random (other): %v", err)
	}
	if err := otherKP.Verify(expectedHash[:], sigBytes); err == nil {
		t.Fatalf("expected verification failure for different keypair, got nil")
	}
}

func TestKeypairSigner_InvalidSecret(t *testing.T) {
	if _, err := NewFromSecret("not-a-stellar-secret"); err == nil {
		t.Fatalf("expected error for invalid secret seed, got nil")
	}
	if _, err := NewFromFull(nil); err == nil {
		t.Fatalf("expected error for nil keypair, got nil")
	}
}
