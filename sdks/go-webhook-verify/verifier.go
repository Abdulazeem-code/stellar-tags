package webhookverify

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/textproto"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	// DefaultTolerance is the default maximum allowed age of a webhook timestamp (5 minutes).
	DefaultTolerance = 5 * time.Minute

	// DefaultFutureSkew is the maximum allowed future clock skew for a webhook timestamp (1 minute).
	DefaultFutureSkew = 1 * time.Minute

	// DefaultMaxBodyBytes is the default maximum request body size read by Middleware (1 MiB).
	DefaultMaxBodyBytes int64 = 1 << 20

	// HeaderSignature is the timestamp-bound HMAC-SHA256 signature header.
	HeaderSignature = "Stellar-Signature"

	// HeaderTimestamp is the ISO 8601 dispatch timestamp header bound into HeaderSignature.
	HeaderTimestamp = "Stellar-Timestamp"

	// HeaderLegacySignature is the legacy body-only HMAC-SHA256 signature header.
	HeaderLegacySignature = "X-Webhook-Signature"

	// HeaderLegacySigAlias is the backward-compatible alias for HeaderLegacySignature.
	HeaderLegacySigAlias = "X-Stellar-Tags-Signature"

	// HeaderLegacyTimestamp is the legacy alias for HeaderTimestamp.
	HeaderLegacyTimestamp = "X-Webhook-Timestamp"

	expectedHexSignatureLen = sha256.Size * 2
)

// Payload represents a verified Stellar Tags webhook JSON object payload.
type Payload map[string]any

// ErrorHandler writes an HTTP error response when Middleware encounters a
// verification failure or request body read error.
type ErrorHandler func(w http.ResponseWriter, r *http.Request, err error)

// Option configures Verify and Middleware behavior.
// Nil options are ignored. Options are applied in order, so later options
// override earlier ones.
type Option func(*config)

type config struct {
	tolerance    time.Duration
	clock        func() time.Time
	allowLegacy  bool
	maxBodyBytes int64
	errorHandler ErrorHandler
}

func defaultConfig() config {
	return config{
		tolerance:    DefaultTolerance,
		clock:        time.Now,
		allowLegacy:  false,
		maxBodyBytes: DefaultMaxBodyBytes,
		errorHandler: defaultErrorHandler,
	}
}

func applyOptions(opts []Option) config {
	cfg := defaultConfig()
	for _, opt := range opts {
		if opt != nil {
			opt(&cfg)
		}
	}
	return cfg
}

// WithTolerance sets the maximum allowed age of a webhook timestamp.
// Passing 0 enforces explicit zero past tolerance; negative durations fail
// with ErrInvalidTolerance.
func WithTolerance(d time.Duration) Option {
	return func(c *config) {
		c.tolerance = d
	}
}

// WithClock overrides the clock function used to obtain the current time.
// Passing nil restores the default clock (time.Now).
func WithClock(fn func() time.Time) Option {
	return func(c *config) {
		if fn == nil {
			c.clock = time.Now
			return
		}
		c.clock = fn
	}
}

// WithNow pins the current time to t (converted to UTC) for deterministic verification.
// Passing the zero time (time.Time{}) restores the default clock (time.Now).
func WithNow(t time.Time) Option {
	return func(c *config) {
		if t.IsZero() {
			c.clock = time.Now
			return
		}
		fixed := t.UTC()
		c.clock = func() time.Time {
			return fixed
		}
	}
}

// WithAllowLegacy enables or disables opt-in fallback to the legacy body-only
// X-Webhook-Signature and X-Stellar-Tags-Signature headers when timestamp-bound
// headers are not both present. Disabled by default.
func WithAllowLegacy(allow bool) Option {
	return func(c *config) {
		c.allowLegacy = allow
	}
}

// WithMaxBodyBytes sets the maximum request body size read by Middleware.
// Values <= 0 fail with ErrInvalidMaxBodyBytes.
func WithMaxBodyBytes(n int64) Option {
	return func(c *config) {
		c.maxBodyBytes = n
	}
}

// WithErrorHandler overrides the HTTP error response written by Middleware for
// verification and request-body read errors. Passing nil restores the default
// error handler. Invalid middleware configuration always fails closed with
// HTTP 500 regardless of the configured error handler.
func WithErrorHandler(fn ErrorHandler) Option {
	return func(c *config) {
		if fn == nil {
			c.errorHandler = defaultErrorHandler
			return
		}
		c.errorHandler = fn
	}
}

// Verify authenticates rawBody against headers using secret and returns the
// decoded JSON object payload.
//
// Verify never mutates rawBody. It validates the timestamp and HMAC-SHA256
// signature before decoding JSON. Configuration errors (ErrEmptySecret,
// ErrInvalidTolerance) are returned directly; verification failures are
// returned as *VerificationError.
func Verify(rawBody []byte, headers http.Header, secret string, opts ...Option) (*Payload, error) {
	cfg := applyOptions(opts)
	if err := validateVerifyConfig(secret, cfg); err != nil {
		return nil, err
	}
	return verifyWithConfig(rawBody, headers, secret, cfg)
}

func validateVerifyConfig(secret string, cfg config) error {
	if secret == "" {
		return ErrEmptySecret
	}
	if cfg.tolerance < 0 {
		return ErrInvalidTolerance
	}
	return nil
}

func verifyWithConfig(rawBody []byte, headers http.Header, secret string, cfg config) (*Payload, error) {
	now := cfg.clock().UTC()

	sig := headerValue(headers, HeaderSignature)
	ts := headerValue(headers, HeaderTimestamp)
	if ts == "" {
		ts = headerValue(headers, HeaderLegacyTimestamp)
	}

	if sig != "" && ts != "" {
		if err := checkTimestamp(ts, now, cfg.tolerance); err != nil {
			return nil, err
		}
		if err := verifySignature(secret, ts, rawBody, sig, true); err != nil {
			return nil, err
		}
	} else {
		if !cfg.allowLegacy {
			return nil, &VerificationError{
				Reason:  ReasonMissingHeader,
				Message: "missing Stellar-Signature or Stellar-Timestamp header",
			}
		}

		legacySig := headerValue(headers, HeaderLegacySignature)
		if legacySig == "" {
			legacySig = headerValue(headers, HeaderLegacySigAlias)
		}
		if legacySig == "" {
			return nil, &VerificationError{
				Reason:  ReasonMissingHeader,
				Message: "missing webhook signature header",
			}
		}

		if ts != "" {
			if err := checkTimestamp(ts, now, cfg.tolerance); err != nil {
				return nil, err
			}
		}

		if err := verifySignature(secret, "", rawBody, legacySig, false); err != nil {
			return nil, err
		}
	}

	return decodePayload(rawBody)
}

func headerValue(headers http.Header, name string) string {
	if len(headers) == 0 {
		return ""
	}

	canonical := textproto.CanonicalMIMEHeaderKey(name)
	if vals := headers[canonical]; len(vals) > 0 && vals[0] != "" {
		return vals[0]
	}

	var matched []string
	for k := range headers {
		if strings.EqualFold(k, name) {
			matched = append(matched, k)
		}
	}
	if len(matched) == 0 {
		return ""
	}
	if len(matched) > 1 {
		sort.Strings(matched)
	}
	for _, k := range matched {
		if vals := headers[k]; len(vals) > 0 && vals[0] != "" {
			return vals[0]
		}
	}
	return ""
}

func checkTimestamp(raw string, now time.Time, tolerance time.Duration) error {
	normalized := raw
	if strings.HasSuffix(normalized, "z") {
		normalized = normalized[:len(normalized)-1] + "Z"
	}

	parsed, err := time.Parse(time.RFC3339Nano, normalized)
	if err != nil {
		return &VerificationError{
			Reason:  ReasonTimestampExpired,
			Message: "invalid RFC 3339 timestamp",
			Err:     err,
		}
	}

	ts := parsed.UTC()
	if ts.Before(now.Add(-tolerance)) {
		return &VerificationError{
			Reason:  ReasonTimestampExpired,
			Message: "timestamp is older than allowed tolerance",
		}
	}
	if ts.After(now.Add(DefaultFutureSkew)) {
		return &VerificationError{
			Reason:  ReasonTimestampTooFarInFuture,
			Message: "timestamp exceeds maximum allowed future skew",
		}
	}
	return nil
}

func verifySignature(secret, timestamp string, rawBody []byte, sig string, bindTimestamp bool) error {
	if len(sig) != expectedHexSignatureLen {
		return &VerificationError{
			Reason:  ReasonInvalidSignature,
			Message: "signature must be a 64-character hex string",
		}
	}

	received, err := hex.DecodeString(sig)
	if err != nil {
		return &VerificationError{
			Reason:  ReasonInvalidSignature,
			Message: "signature is not valid hexadecimal",
			Err:     err,
		}
	}

	mac := hmac.New(sha256.New, []byte(secret))
	if bindTimestamp {
		mac.Write([]byte(timestamp))
		mac.Write([]byte{'.'})
	}
	mac.Write(rawBody)
	expected := mac.Sum(nil)

	if !hmac.Equal(expected, received) {
		return &VerificationError{
			Reason:  ReasonInvalidSignature,
			Message: "signature mismatch",
		}
	}
	return nil
}

func decodePayload(rawBody []byte) (*Payload, error) {
	if !utf8.Valid(rawBody) {
		return nil, &VerificationError{
			Reason:  ReasonInvalidPayload,
			Message: "payload must be valid UTF-8",
		}
	}

	var payload Payload
	if err := json.Unmarshal(rawBody, &payload); err != nil {
		return nil, &VerificationError{
			Reason:  ReasonInvalidPayload,
			Message: "payload must be a valid JSON object",
			Err:     err,
		}
	}
	if payload == nil {
		return nil, &VerificationError{
			Reason:  ReasonInvalidPayload,
			Message: "payload must be a JSON object",
		}
	}
	return &payload, nil
}
