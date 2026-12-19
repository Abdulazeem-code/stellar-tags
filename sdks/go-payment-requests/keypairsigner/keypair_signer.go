// Package keypairsigner provides an optional SEP-53 Signer implementation
// backed by github.com/stellar/go/keypair.
//
// It lives in its own Go module so the core paymentrequests package stays
// completely dependency-free.
package keypairsigner

import (
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"

	"github.com/stellar/go/keypair"
)

// SEP53Prefix is the domain-separation prefix defined by SEP-53 ("Sign and Verify Messages").
const SEP53Prefix = "Stellar Signed Message:\n"

// KeypairSigner signs Stellar Tags ownership messages using a Stellar Ed25519
// secret keypair and the SEP-53 message hash.
//
// It satisfies paymentrequests.Signer via Sign(message string) (string, string, error).
type KeypairSigner struct {
	kp *keypair.Full
}

// NewFromSecret constructs a KeypairSigner from a Stellar secret seed (S...).
func NewFromSecret(secretSeed string) (*KeypairSigner, error) {
	kp, err := keypair.ParseFull(secretSeed)
	if err != nil {
		return nil, fmt.Errorf("keypairsigner: parse secret seed: %w", err)
	}
	return &KeypairSigner{kp: kp}, nil
}

// NewFromFull constructs a KeypairSigner from an existing *keypair.Full.
func NewFromFull(kp *keypair.Full) (*KeypairSigner, error) {
	if kp == nil {
		return nil, errors.New("keypairsigner: keypair is nil")
	}
	return &KeypairSigner{kp: kp}, nil
}

// Address returns the Stellar public key (G...) associated with this signer.
func (s *KeypairSigner) Address() string {
	return s.kp.Address()
}

// SEP53Hash computes the SHA-256 digest of "Stellar Signed Message:\n" + message.
func SEP53Hash(message string) [32]byte {
	h := sha256.New()
	_, _ = h.Write([]byte(SEP53Prefix))
	_, _ = h.Write([]byte(message))
	var sum [32]byte
	copy(sum[:], h.Sum(nil))
	return sum
}

// Sign computes the SEP-53 hash of message, signs the 32-byte digest with the
// Ed25519 keypair, and returns the base64-encoded signature and Stellar address.
func (s *KeypairSigner) Sign(message string) (signatureB64, address string, err error) {
	if s == nil || s.kp == nil {
		return "", "", errors.New("keypairsigner: signer is not initialized")
	}
	digest := SEP53Hash(message)
	sig, err := s.kp.Sign(digest[:])
	if err != nil {
		return "", "", fmt.Errorf("keypairsigner: sign digest: %w", err)
	}
	return base64.StdEncoding.EncodeToString(sig), s.kp.Address(), nil
}
