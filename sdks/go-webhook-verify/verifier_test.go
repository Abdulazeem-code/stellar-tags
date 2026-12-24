package webhookverify_test

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	webhookverify "github.com/Abdulazeem-code/stellar-tags/sdks/go-webhook-verify"
)

const (
	testSecret    = "local-test-secret"
	testTimestamp = "2026-11-21T10:00:00.000Z"

	// Independent known-answer HMAC-SHA256 digests for testSecret, testTimestamp, and testBody.
	// Not computed by any Go signing helper in this test file.
	testKnownBoundSignature  = "473e5e5c2f79eff477ff7d728a063c745362738b67d88720b0eb085d62fb1268"
	testKnownLegacySignature = "0517b08275f94a1eb21f6348befc5924051781cd9ab5deadd4a449b7a5f40ac4"
)

var (
	testNow  = time.Date(2026, 11, 21, 10, 0, 0, 0, time.UTC)
	testBody = []byte(`{"event":"payment.received","id":"evt_123"}`)
)

func computeTestHMAC(secret string, message []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(message)
	return hex.EncodeToString(mac.Sum(nil))
}

func makeBoundHeaders(body []byte, timestamp, secret string) http.Header {
	msg := make([]byte, 0, len(timestamp)+1+len(body))
	msg = append(msg, timestamp...)
	msg = append(msg, '.')
	msg = append(msg, body...)

	h := make(http.Header)
	h.Set(webhookverify.HeaderTimestamp, timestamp)
	h.Set(webhookverify.HeaderSignature, computeTestHMAC(secret, msg))
	return h
}

func assertVerificationError(t *testing.T, err error, wantReason webhookverify.Reason, wantSentinel error) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected error %q, got nil", wantReason)
	}
	if !errors.Is(err, wantSentinel) {
		t.Errorf("errors.Is(%v, %v) = false, want true", err, wantSentinel)
	}
	var verr *webhookverify.VerificationError
	if !errors.As(err, &verr) {
		t.Fatalf("expected *VerificationError, got %T (%v)", err, err)
	}
	if verr.Reason != wantReason {
		t.Errorf("VerificationError.Reason = %q, want %q", verr.Reason, wantReason)
	}
	if verr.Error() == "" {
		t.Error("VerificationError.Error() must not be empty")
	}
}

func TestVerifyKnownAnswerVectors(t *testing.T) {
	t.Run("timestamp-bound known-answer vector", func(t *testing.T) {
		headers := http.Header{
			webhookverify.HeaderTimestamp: {testTimestamp},
			webhookverify.HeaderSignature: {testKnownBoundSignature},
		}
		payload, err := webhookverify.Verify(testBody, headers, testSecret, webhookverify.WithNow(testNow))
		if err != nil {
			t.Fatalf("Verify() unexpected error: %v", err)
		}
		if payload == nil {
			t.Fatal("Verify() returned nil payload")
		}
		if (*payload)["event"] != "payment.received" || (*payload)["id"] != "evt_123" {
			t.Fatalf("unexpected payload: %#v", *payload)
		}
	})

	t.Run("timestamp-bound known-answer vector uppercase hex", func(t *testing.T) {
		headers := http.Header{
			webhookverify.HeaderTimestamp: {testTimestamp},
			webhookverify.HeaderSignature: {strings.ToUpper(testKnownBoundSignature)},
		}
		payload, err := webhookverify.Verify(testBody, headers, testSecret, webhookverify.WithNow(testNow))
		if err != nil {
			t.Fatalf("Verify() unexpected error: %v", err)
		}
		if (*payload)["id"] != "evt_123" {
			t.Fatalf("unexpected payload: %#v", *payload)
		}
	})

	t.Run("legacy body-only known-answer vector", func(t *testing.T) {
		headers := http.Header{
			webhookverify.HeaderLegacySignature: {testKnownLegacySignature},
		}
		payload, err := webhookverify.Verify(
			testBody,
			headers,
			testSecret,
			webhookverify.WithNow(testNow),
			webhookverify.WithAllowLegacy(true),
		)
		if err != nil {
			t.Fatalf("Verify() unexpected error: %v", err)
		}
		if (*payload)["event"] != "payment.received" || (*payload)["id"] != "evt_123" {
			t.Fatalf("unexpected payload: %#v", *payload)
		}
	})
}

func TestVerifyTimestampBoundValid(t *testing.T) {
	t.Run("accepts various RFC3339 timestamp formats and preserves exact header bytes", func(t *testing.T) {
		timestamps := []string{
			"2026-11-21T10:00:00Z",
			"2026-11-21T10:00:00.000Z",
			"2026-11-21T10:00:00.123456789Z",
			"2026-11-21T10:00:00z",
			"2026-11-21T10:00:00.000z",
			"2026-11-21T12:00:00+02:00",
			"2026-11-21T05:00:00.500-05:00",
		}
		for _, ts := range timestamps {
			t.Run(ts, func(t *testing.T) {
				headers := makeBoundHeaders(testBody, ts, testSecret)
				payload, err := webhookverify.Verify(testBody, headers, testSecret, webhookverify.WithNow(testNow))
				if err != nil {
					t.Fatalf("Verify(%q) unexpected error: %v", ts, err)
				}
				if (*payload)["event"] != "payment.received" {
					t.Fatalf("unexpected payload: %#v", *payload)
				}
			})
		}
	})

	t.Run("accepts X-Webhook-Timestamp fallback with Stellar-Signature", func(t *testing.T) {
		headers := make(http.Header)
		headers.Set(webhookverify.HeaderLegacyTimestamp, testTimestamp)
		headers.Set(webhookverify.HeaderSignature, testKnownBoundSignature)

		payload, err := webhookverify.Verify(testBody, headers, testSecret, webhookverify.WithNow(testNow))
		if err != nil {
			t.Fatalf("Verify() unexpected error: %v", err)
		}
		if (*payload)["id"] != "evt_123" {
			t.Fatalf("unexpected payload: %#v", *payload)
		}
	})

	t.Run("supports non-canonical HTTP header map keys", func(t *testing.T) {
		headers := http.Header{
			"stellar-timestamp": {testTimestamp},
			"STELLAR-SIGNATURE": {testKnownBoundSignature},
		}
		payload, err := webhookverify.Verify(testBody, headers, testSecret, webhookverify.WithNow(testNow))
		if err != nil {
			t.Fatalf("Verify() unexpected error: %v", err)
		}
		if (*payload)["event"] != "payment.received" {
			t.Fatalf("unexpected payload: %#v", *payload)
		}
	})

	t.Run("uses first value for multi-value headers", func(t *testing.T) {
		headers := http.Header{
			webhookverify.HeaderTimestamp: {testTimestamp, "invalid-ignored"},
			webhookverify.HeaderSignature: {testKnownBoundSignature, "0000"},
		}
		if _, err := webhookverify.Verify(testBody, headers, testSecret, webhookverify.WithNow(testNow)); err != nil {
			t.Fatalf("Verify() unexpected error: %v", err)
		}
	})

	t.Run("accepts exact past and future skew boundaries", func(t *testing.T) {
		atPastLimit := testNow.Add(-webhookverify.DefaultTolerance).Format(time.RFC3339Nano)
		if _, err := webhookverify.Verify(testBody, makeBoundHeaders(testBody, atPastLimit, testSecret), testSecret, webhookverify.WithNow(testNow)); err != nil {
			t.Fatalf("expected exact past boundary to pass, got: %v", err)
		}

		atFutureLimit := testNow.Add(webhookverify.DefaultFutureSkew).Format(time.RFC3339Nano)
		if _, err := webhookverify.Verify(testBody, makeBoundHeaders(testBody, atFutureLimit, testSecret), testSecret, webhookverify.WithNow(testNow)); err != nil {
			t.Fatalf("expected exact future boundary to pass, got: %v", err)
		}
	})

	t.Run("supports explicit zero tolerance", func(t *testing.T) {
		exact := testNow.Format(time.RFC3339Nano)
		if _, err := webhookverify.Verify(
			testBody,
			makeBoundHeaders(testBody, exact, testSecret),
			testSecret,
			webhookverify.WithNow(testNow),
			webhookverify.WithTolerance(0),
		); err != nil {
			t.Fatalf("expected exact timestamp with zero tolerance to pass, got: %v", err)
		}

		oneNsOld := testNow.Add(-time.Nanosecond).Format(time.RFC3339Nano)
		_, err := webhookverify.Verify(
			testBody,
			makeBoundHeaders(testBody, oneNsOld, testSecret),
			testSecret,
			webhookverify.WithNow(testNow),
			webhookverify.WithTolerance(0),
		)
		assertVerificationError(t, err, webhookverify.ReasonTimestampExpired, webhookverify.ErrTimestampExpired)
	})

	t.Run("accepts empty JSON object and raw formatting without mutating caller slice", func(t *testing.T) {
		raw := []byte("{\n  \"event\": \"payment.received\",\n  \"note\": \"hello\\u0020world\"\n}")
		rawCopy := bytes.Clone(raw)

		payload, err := webhookverify.Verify(raw, makeBoundHeaders(raw, testTimestamp, testSecret), testSecret, webhookverify.WithNow(testNow))
		if err != nil {
			t.Fatalf("Verify() unexpected error: %v", err)
		}
		if (*payload)["note"] != "hello world" {
			t.Fatalf("unexpected payload: %#v", *payload)
		}
		if !bytes.Equal(raw, rawCopy) {
			t.Fatal("Verify() mutated caller rawBody slice")
		}

		emptyObj := []byte("{}")
		emptyPayload, err := webhookverify.Verify(emptyObj, makeBoundHeaders(emptyObj, testTimestamp, testSecret), testSecret, webhookverify.WithNow(testNow))
		if err != nil {
			t.Fatalf("Verify({}) unexpected error: %v", err)
		}
		if emptyPayload == nil || len(*emptyPayload) != 0 {
			t.Fatalf("expected empty non-nil Payload, got %#v", emptyPayload)
		}
	})
}

func TestVerifyMissingHeaders(t *testing.T) {
	cases := []struct {
		name    string
		headers http.Header
		opts    []webhookverify.Option
	}{
		{
			name:    "nil headers",
			headers: nil,
		},
		{
			name:    "empty headers",
			headers: http.Header{},
		},
		{
			name: "signature without timestamp",
			headers: http.Header{
				webhookverify.HeaderSignature: {testKnownBoundSignature},
			},
		},
		{
			name: "timestamp without signature",
			headers: http.Header{
				webhookverify.HeaderTimestamp: {testTimestamp},
			},
		},
		{
			name: "empty string header values",
			headers: http.Header{
				webhookverify.HeaderTimestamp: {""},
				webhookverify.HeaderSignature: {""},
			},
		},
		{
			name: "legacy X-Webhook-Signature rejected when opt-in disabled",
			headers: http.Header{
				webhookverify.HeaderLegacySignature: {testKnownLegacySignature},
			},
		},
		{
			name: "legacy X-Stellar-Tags-Signature rejected when opt-in disabled",
			headers: http.Header{
				webhookverify.HeaderLegacySigAlias: {testKnownLegacySignature},
			},
		},
		{
			name:    "legacy opt-in enabled with no signature headers",
			headers: http.Header{webhookverify.HeaderTimestamp: {testTimestamp}},
			opts:    []webhookverify.Option{webhookverify.WithAllowLegacy(true)},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			opts := append([]webhookverify.Option{webhookverify.WithNow(testNow)}, tc.opts...)
			_, err := webhookverify.Verify(testBody, tc.headers, testSecret, opts...)
			assertVerificationError(t, err, webhookverify.ReasonMissingHeader, webhookverify.ErrMissingHeader)
		})
	}
}

func TestVerifyTimestampValidation(t *testing.T) {
	cases := []struct {
		name         string
		timestamp    string
		wantReason   webhookverify.Reason
		wantSentinel error
	}{
		{
			name:         "expired by 1 second",
			timestamp:    testNow.Add(-301 * time.Second).Format(time.RFC3339Nano),
			wantReason:   webhookverify.ReasonTimestampExpired,
			wantSentinel: webhookverify.ErrTimestampExpired,
		},
		{
			name:         "expired by 1 nanosecond",
			timestamp:    testNow.Add(-webhookverify.DefaultTolerance - time.Nanosecond).Format(time.RFC3339Nano),
			wantReason:   webhookverify.ReasonTimestampExpired,
			wantSentinel: webhookverify.ErrTimestampExpired,
		},
		{
			name:         "future by 1 second",
			timestamp:    testNow.Add(61 * time.Second).Format(time.RFC3339Nano),
			wantReason:   webhookverify.ReasonTimestampTooFarInFuture,
			wantSentinel: webhookverify.ErrTimestampTooFarInFuture,
		},
		{
			name:         "future by 1 nanosecond",
			timestamp:    testNow.Add(webhookverify.DefaultFutureSkew + time.Nanosecond).Format(time.RFC3339Nano),
			wantReason:   webhookverify.ReasonTimestampTooFarInFuture,
			wantSentinel: webhookverify.ErrTimestampTooFarInFuture,
		},
		{
			name:         "malformed timestamp",
			timestamp:    "not-a-timestamp",
			wantReason:   webhookverify.ReasonTimestampExpired,
			wantSentinel: webhookverify.ErrTimestampExpired,
		},
		{
			name:         "unix epoch integer string",
			timestamp:    "1795255200",
			wantReason:   webhookverify.ReasonTimestampExpired,
			wantSentinel: webhookverify.ErrTimestampExpired,
		},
		{
			name:         "naive ISO 8601 timestamp without timezone",
			timestamp:    "2026-11-21T10:00:00",
			wantReason:   webhookverify.ReasonTimestampExpired,
			wantSentinel: webhookverify.ErrTimestampExpired,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			headers := makeBoundHeaders(testBody, tc.timestamp, testSecret)
			_, err := webhookverify.Verify(testBody, headers, testSecret, webhookverify.WithNow(testNow))
			assertVerificationError(t, err, tc.wantReason, tc.wantSentinel)
		})
	}

	t.Run("timestamp freshness is checked before signature", func(t *testing.T) {
		expired := testNow.Add(-10 * time.Minute).Format(time.RFC3339Nano)
		headers := http.Header{
			webhookverify.HeaderTimestamp: {expired},
			webhookverify.HeaderSignature: {"not-even-valid-hex"},
		}
		_, err := webhookverify.Verify(testBody, headers, testSecret, webhookverify.WithNow(testNow))
		assertVerificationError(t, err, webhookverify.ReasonTimestampExpired, webhookverify.ErrTimestampExpired)
	})
}

func TestVerifySignatureValidation(t *testing.T) {
	t.Run("wrong secret", func(t *testing.T) {
		headers := makeBoundHeaders(testBody, testTimestamp, "wrong-secret")
		_, err := webhookverify.Verify(testBody, headers, testSecret, webhookverify.WithNow(testNow))
		assertVerificationError(t, err, webhookverify.ReasonInvalidSignature, webhookverify.ErrInvalidSignature)
	})

	t.Run("modified body", func(t *testing.T) {
		headers := makeBoundHeaders(testBody, testTimestamp, testSecret)
		tampered := []byte(`{"event":"payment.received","id":"evt_999"}`)
		_, err := webhookverify.Verify(tampered, headers, testSecret, webhookverify.WithNow(testNow))
		assertVerificationError(t, err, webhookverify.ReasonInvalidSignature, webhookverify.ErrInvalidSignature)
	})

	t.Run("re-serialized JSON with different spacing", func(t *testing.T) {
		headers := makeBoundHeaders(testBody, testTimestamp, testSecret)
		reformatted := []byte(`{"event": "payment.received", "id": "evt_123"}`)
		_, err := webhookverify.Verify(reformatted, headers, testSecret, webhookverify.WithNow(testNow))
		assertVerificationError(t, err, webhookverify.ReasonInvalidSignature, webhookverify.ErrInvalidSignature)
	})

	t.Run("swapped timestamp header", func(t *testing.T) {
		headers := makeBoundHeaders(testBody, testTimestamp, testSecret)
		headers.Set(webhookverify.HeaderTimestamp, testNow.Add(10*time.Second).Format(time.RFC3339Nano))
		_, err := webhookverify.Verify(testBody, headers, testSecret, webhookverify.WithNow(testNow))
		assertVerificationError(t, err, webhookverify.ReasonInvalidSignature, webhookverify.ErrInvalidSignature)
	})

	t.Run("lowercase z header does not match digest computed over uppercase Z", func(t *testing.T) {
		headers := http.Header{
			webhookverify.HeaderTimestamp: {"2026-11-21T10:00:00.000z"},
			webhookverify.HeaderSignature: {testKnownBoundSignature},
		}
		_, err := webhookverify.Verify(testBody, headers, testSecret, webhookverify.WithNow(testNow))
		assertVerificationError(t, err, webhookverify.ReasonInvalidSignature, webhookverify.ErrInvalidSignature)
	})

	malformedSigs := []struct {
		name string
		sig  string
	}{
		{name: "too short", sig: "abcd"},
		{name: "too long", sig: testKnownBoundSignature + "00"},
		{name: "non-hex characters", sig: strings.Repeat("g", 64)},
		{name: "sha256 prefix", sig: "sha256=" + testKnownBoundSignature},
		{name: "leading whitespace", sig: " " + testKnownBoundSignature[:63]},
		{name: "trailing whitespace", sig: testKnownBoundSignature[:63] + " "},
	}

	for _, tc := range malformedSigs {
		t.Run(tc.name, func(t *testing.T) {
			headers := http.Header{
				webhookverify.HeaderTimestamp: {testTimestamp},
				webhookverify.HeaderSignature: {tc.sig},
			}
			_, err := webhookverify.Verify(testBody, headers, testSecret, webhookverify.WithNow(testNow))
			assertVerificationError(t, err, webhookverify.ReasonInvalidSignature, webhookverify.ErrInvalidSignature)
		})
	}
}

func TestVerifyLegacyMode(t *testing.T) {
	t.Run("accepts X-Stellar-Tags-Signature alias when enabled", func(t *testing.T) {
		headers := http.Header{
			webhookverify.HeaderLegacySigAlias: {testKnownLegacySignature},
		}
		payload, err := webhookverify.Verify(
			testBody,
			headers,
			testSecret,
			webhookverify.WithNow(testNow),
			webhookverify.WithAllowLegacy(true),
		)
		if err != nil {
			t.Fatalf("Verify() unexpected error: %v", err)
		}
		if (*payload)["id"] != "evt_123" {
			t.Fatalf("unexpected payload: %#v", *payload)
		}
	})

	t.Run("X-Webhook-Signature takes precedence over X-Stellar-Tags-Signature", func(t *testing.T) {
		headers := http.Header{
			webhookverify.HeaderLegacySignature: {testKnownLegacySignature},
			webhookverify.HeaderLegacySigAlias:  {strings.Repeat("0", 64)},
		}
		if _, err := webhookverify.Verify(
			testBody,
			headers,
			testSecret,
			webhookverify.WithNow(testNow),
			webhookverify.WithAllowLegacy(true),
		); err != nil {
			t.Fatalf("Verify() unexpected error: %v", err)
		}
	})

	t.Run("enforces freshness when legacy timestamp header is present", func(t *testing.T) {
		freshHeaders := http.Header{
			webhookverify.HeaderLegacySignature: {testKnownLegacySignature},
			webhookverify.HeaderLegacyTimestamp: {testTimestamp},
		}
		if _, err := webhookverify.Verify(
			testBody,
			freshHeaders,
			testSecret,
			webhookverify.WithNow(testNow),
			webhookverify.WithAllowLegacy(true),
		); err != nil {
			t.Fatalf("expected fresh legacy webhook to pass, got: %v", err)
		}

		expiredHeaders := http.Header{
			webhookverify.HeaderLegacySignature: {testKnownLegacySignature},
			webhookverify.HeaderLegacyTimestamp: {testNow.Add(-6 * time.Minute).Format(time.RFC3339Nano)},
		}
		_, err := webhookverify.Verify(
			testBody,
			expiredHeaders,
			testSecret,
			webhookverify.WithNow(testNow),
			webhookverify.WithAllowLegacy(true),
		)
		assertVerificationError(t, err, webhookverify.ReasonTimestampExpired, webhookverify.ErrTimestampExpired)

		futureHeaders := http.Header{
			webhookverify.HeaderLegacySignature: {testKnownLegacySignature},
			webhookverify.HeaderTimestamp:       {testNow.Add(2 * time.Minute).Format(time.RFC3339Nano)},
		}
		_, err = webhookverify.Verify(
			testBody,
			futureHeaders,
			testSecret,
			webhookverify.WithNow(testNow),
			webhookverify.WithAllowLegacy(true),
		)
		assertVerificationError(t, err, webhookverify.ReasonTimestampTooFarInFuture, webhookverify.ErrTimestampTooFarInFuture)
	})

	t.Run("rejects wrong secret and modified body in legacy mode", func(t *testing.T) {
		headers := http.Header{
			webhookverify.HeaderLegacySignature: {testKnownLegacySignature},
		}
		_, err := webhookverify.Verify(
			testBody,
			headers,
			"wrong-secret",
			webhookverify.WithNow(testNow),
			webhookverify.WithAllowLegacy(true),
		)
		assertVerificationError(t, err, webhookverify.ReasonInvalidSignature, webhookverify.ErrInvalidSignature)

		_, err = webhookverify.Verify(
			[]byte(`{"event":"tampered"}`),
			headers,
			testSecret,
			webhookverify.WithNow(testNow),
			webhookverify.WithAllowLegacy(true),
		)
		assertVerificationError(t, err, webhookverify.ReasonInvalidSignature, webhookverify.ErrInvalidSignature)
	})

	t.Run("falls back to legacy signature when Stellar-Signature is present without timestamp", func(t *testing.T) {
		headers := http.Header{
			webhookverify.HeaderSignature:       {testKnownBoundSignature},
			webhookverify.HeaderLegacySignature: {testKnownLegacySignature},
		}
		payload, err := webhookverify.Verify(
			testBody,
			headers,
			testSecret,
			webhookverify.WithNow(testNow),
			webhookverify.WithAllowLegacy(true),
		)
		if err != nil {
			t.Fatalf("Verify() unexpected error: %v", err)
		}
		if (*payload)["event"] != "payment.received" {
			t.Fatalf("unexpected payload: %#v", *payload)
		}
	})
}

func TestVerifyPayloadValidation(t *testing.T) {
	invalidPayloads := []struct {
		name string
		body []byte
	}{
		{name: "empty body", body: []byte("")},
		{name: "whitespace only", body: []byte("   ")},
		{name: "malformed JSON", body: []byte("{invalid")},
		{name: "JSON null", body: []byte("null")},
		{name: "padded JSON null", body: []byte("  null  ")},
		{name: "JSON array", body: []byte(`["payment.received"]`)},
		{name: "JSON string", body: []byte(`"payment.received"`)},
		{name: "JSON number", body: []byte("42")},
		{name: "JSON boolean", body: []byte("true")},
		{name: "trailing garbage", body: []byte(`{"event":"ok"} trailing`)},
		{name: "multiple JSON objects", body: []byte(`{"a":1}{"b":2}`)},
		{name: "invalid UTF-8 bytes", body: []byte{'"', 0xff, 0xfe, '"'}},
		{name: "invalid UTF-8 inside object", body: []byte{'{', '"', 'a', '"', ':', '"', 0xff, '"', '}'}},
	}

	for _, tc := range invalidPayloads {
		t.Run(tc.name, func(t *testing.T) {
			headers := makeBoundHeaders(tc.body, testTimestamp, testSecret)
			_, err := webhookverify.Verify(tc.body, headers, testSecret, webhookverify.WithNow(testNow))
			assertVerificationError(t, err, webhookverify.ReasonInvalidPayload, webhookverify.ErrInvalidPayload)
		})
	}

	t.Run("authenticates before decoding JSON", func(t *testing.T) {
		badBody := []byte("not-json-at-all")
		headers := http.Header{
			webhookverify.HeaderTimestamp: {testTimestamp},
			webhookverify.HeaderSignature: {strings.Repeat("a", 64)},
		}
		_, err := webhookverify.Verify(badBody, headers, testSecret, webhookverify.WithNow(testNow))
		assertVerificationError(t, err, webhookverify.ReasonInvalidSignature, webhookverify.ErrInvalidSignature)
	})
}

func TestVerifyOptionsAndConfigErrors(t *testing.T) {
	t.Run("rejects empty secret as configuration error", func(t *testing.T) {
		_, err := webhookverify.Verify(testBody, makeBoundHeaders(testBody, testTimestamp, testSecret), "", webhookverify.WithNow(testNow))
		if !errors.Is(err, webhookverify.ErrEmptySecret) {
			t.Fatalf("expected ErrEmptySecret, got %v", err)
		}
		var verr *webhookverify.VerificationError
		if errors.As(err, &verr) {
			t.Fatalf("expected configuration error, not *VerificationError: %v", verr)
		}
	})

	t.Run("rejects negative tolerance as configuration error", func(t *testing.T) {
		_, err := webhookverify.Verify(
			testBody,
			makeBoundHeaders(testBody, testTimestamp, testSecret),
			testSecret,
			webhookverify.WithNow(testNow),
			webhookverify.WithTolerance(-time.Second),
		)
		if !errors.Is(err, webhookverify.ErrInvalidTolerance) {
			t.Fatalf("expected ErrInvalidTolerance, got %v", err)
		}
		var verr *webhookverify.VerificationError
		if errors.As(err, &verr) {
			t.Fatalf("expected configuration error, not *VerificationError: %v", verr)
		}
	})

	t.Run("ignores nil options and applies later options in order", func(t *testing.T) {
		headers := makeBoundHeaders(testBody, testTimestamp, testSecret)
		payload, err := webhookverify.Verify(
			testBody,
			headers,
			testSecret,
			nil,
			webhookverify.WithTolerance(-time.Second),
			webhookverify.WithTolerance(time.Minute),
			webhookverify.WithNow(testNow),
			nil,
		)
		if err != nil {
			t.Fatalf("Verify() unexpected error: %v", err)
		}
		if (*payload)["id"] != "evt_123" {
			t.Fatalf("unexpected payload: %#v", *payload)
		}
	})

	t.Run("WithClock(nil) and WithNow(zero) restore default clock", func(t *testing.T) {
		now := time.Now().UTC()
		ts := now.Format(time.RFC3339Nano)
		headers := makeBoundHeaders(testBody, ts, testSecret)

		farPast := time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC)

		if _, err := webhookverify.Verify(
			testBody,
			headers,
			testSecret,
			webhookverify.WithNow(farPast),
			webhookverify.WithClock(nil),
		); err != nil {
			t.Fatalf("expected WithClock(nil) to restore time.Now, got: %v", err)
		}

		if _, err := webhookverify.Verify(
			testBody,
			headers,
			testSecret,
			webhookverify.WithNow(farPast),
			webhookverify.WithNow(time.Time{}),
		); err != nil {
			t.Fatalf("expected WithNow(zero) to restore time.Now, got: %v", err)
		}
	})

	t.Run("VerificationError Error and Unwrap", func(t *testing.T) {
		baseErr := errors.New("underlying")
		verr := &webhookverify.VerificationError{
			Reason: webhookverify.ReasonInvalidPayload,
			Err:    baseErr,
		}
		if verr.Error() != "webhookverify: INVALID_PAYLOAD" {
			t.Errorf("Error() = %q, want %q", verr.Error(), "webhookverify: INVALID_PAYLOAD")
		}
		if !errors.Is(verr, baseErr) {
			t.Error("expected Unwrap() to expose underlying error")
		}
		if errors.Is(verr, webhookverify.ErrMissingHeader) {
			t.Error("unexpected match for unrelated sentinel")
		}
	})
}
