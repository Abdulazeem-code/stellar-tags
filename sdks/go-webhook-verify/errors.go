package webhookverify

import (
	"errors"
	"fmt"
)

// Reason identifies the canonical cause of a webhook verification failure.
type Reason string

const (
	// ReasonMissingHeader indicates a required signature or timestamp header is absent.
	ReasonMissingHeader Reason = "MISSING_HEADER"

	// ReasonInvalidSignature indicates the HMAC-SHA256 signature is malformed or does not match.
	ReasonInvalidSignature Reason = "INVALID_SIGNATURE"

	// ReasonTimestampExpired indicates the timestamp header is invalid or older than the allowed tolerance.
	ReasonTimestampExpired Reason = "TIMESTAMP_EXPIRED"

	// ReasonTimestampTooFarInFuture indicates the timestamp header exceeds the allowed future clock skew.
	ReasonTimestampTooFarInFuture Reason = "TIMESTAMP_TOO_FAR_IN_FUTURE"

	// ReasonInvalidPayload indicates the authenticated body is not a valid UTF-8 JSON object.
	ReasonInvalidPayload Reason = "INVALID_PAYLOAD"
)

// Sentinel errors returned directly or matched via errors.Is against *VerificationError.
var (
	// ErrMissingHeader matches *VerificationError with ReasonMissingHeader.
	ErrMissingHeader = errors.New("webhookverify: missing required header")

	// ErrInvalidSignature matches *VerificationError with ReasonInvalidSignature.
	ErrInvalidSignature = errors.New("webhookverify: invalid signature")

	// ErrTimestampExpired matches *VerificationError with ReasonTimestampExpired.
	ErrTimestampExpired = errors.New("webhookverify: timestamp expired")

	// ErrTimestampTooFarInFuture matches *VerificationError with ReasonTimestampTooFarInFuture.
	ErrTimestampTooFarInFuture = errors.New("webhookverify: timestamp too far in future")

	// ErrInvalidPayload matches *VerificationError with ReasonInvalidPayload.
	ErrInvalidPayload = errors.New("webhookverify: invalid payload")

	// ErrEmptySecret is a configuration error returned when the webhook secret is empty.
	ErrEmptySecret = errors.New("webhookverify: webhook secret must not be empty")

	// ErrInvalidTolerance is a configuration error returned when a negative tolerance is configured.
	ErrInvalidTolerance = errors.New("webhookverify: tolerance must be non-negative")

	// ErrInvalidMaxBodyBytes is a configuration error returned when a non-positive body limit is configured.
	ErrInvalidMaxBodyBytes = errors.New("webhookverify: max body bytes must be positive")
)

// VerificationError describes a webhook verification failure with its canonical Reason.
type VerificationError struct {
	Reason  Reason
	Message string
	Err     error
}

// Error implements the error interface.
func (e *VerificationError) Error() string {
	if e.Message != "" {
		return fmt.Sprintf("webhookverify: %s: %s", e.Reason, e.Message)
	}
	return fmt.Sprintf("webhookverify: %s", e.Reason)
}

// Unwrap returns the underlying cause, if any.
func (e *VerificationError) Unwrap() error {
	return e.Err
}

// Is enables errors.Is matching against the package's verification sentinel errors.
func (e *VerificationError) Is(target error) bool {
	switch target {
	case ErrMissingHeader:
		return e.Reason == ReasonMissingHeader
	case ErrInvalidSignature:
		return e.Reason == ReasonInvalidSignature
	case ErrTimestampExpired:
		return e.Reason == ReasonTimestampExpired
	case ErrTimestampTooFarInFuture:
		return e.Reason == ReasonTimestampTooFarInFuture
	case ErrInvalidPayload:
		return e.Reason == ReasonInvalidPayload
	default:
		return false
	}
}
