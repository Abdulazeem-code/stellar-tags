# Stellar Tags Go Webhook Verifier

Zero-dependency Go 1.22+ package for verifying Stellar Tags HMAC-SHA256 webhook signatures using only the Go standard library.

The verifier authenticates the exact raw request body bytes and validates timestamp freshness before decoding JSON, protecting against tampering and replay attacks.

## Requirements

- Go 1.22 or later

## Installation

```bash
go get github.com/Abdulazeem-code/stellar-tags/sdks/go-webhook-verify
```

Copy `.env.example` when running local testnet webhook handlers and supply your own webhook signing secret:

```bash
cp .env.example .env
```

## Quickstart: Standalone `Verify`

Read the raw HTTP request body bytes without decoding and re-serializing JSON:

```go
package main

import (
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"

	webhookverify "github.com/Abdulazeem-code/stellar-tags/sdks/go-webhook-verify"
)

func main() {
	secret := os.Getenv("STELLAR_TAGS_WEBHOOK_SECRET")
	if secret == "" {
		log.Fatal("STELLAR_TAGS_WEBHOOK_SECRET is required")
	}

	http.HandleFunc("/webhooks/stellar-tags", func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, webhookverify.DefaultMaxBodyBytes)
		rawBody, err := io.ReadAll(r.Body)
		if err != nil {
			http.Error(w, "invalid request body", http.StatusBadRequest)
			return
		}

		payload, err := webhookverify.Verify(rawBody, r.Header, secret)
		if err != nil {
			var verr *webhookverify.VerificationError
			if errors.As(err, &verr) {
				http.Error(w, string(verr.Reason), http.StatusUnauthorized)
				return
			}
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}

		fmt.Println("Verified event:", (*payload)["event"])
		w.WriteHeader(http.StatusOK)
	})

	log.Fatal(http.ListenAndServe(":8080", nil))
}
```

## `net/http` Middleware

`Middleware` reads and bounds the incoming request body (`DefaultMaxBodyBytes` = 1 MiB), verifies the signature and timestamp, restores `r.Body` for downstream handlers, and stores both `*Payload` and raw body bytes in `r.Context()`:

```go
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"

	webhookverify "github.com/Abdulazeem-code/stellar-tags/sdks/go-webhook-verify"
)

func main() {
	secret := os.Getenv("STELLAR_TAGS_WEBHOOK_SECRET")

	mux := http.NewServeMux()
	mux.Handle("/webhooks/stellar-tags", webhookverify.Middleware(secret)(
		http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			payload, ok := webhookverify.PayloadFromContext(r.Context())
			if !ok {
				w.WriteHeader(http.StatusInternalServerError)
				return
			}
			fmt.Println("Verified event:", (*payload)["event"])

			// Optional: decode the restored r.Body into a strongly typed struct.
			var typed struct {
				Event   string `json:"event"`
				EventID string `json:"event_id"`
			}
			if err := json.NewDecoder(r.Body).Decode(&typed); err != nil {
				http.Error(w, "decode failed", http.StatusBadRequest)
				return
			}

			w.WriteHeader(http.StatusOK)
		}),
	))

	log.Fatal(http.ListenAndServe(":8080", mux))
}
```

Use `RawBodyFromContext(r.Context())` to retrieve a defensive copy of the verified raw bytes directly from the request context.

## Options

Functional options apply in order, and `nil` options are ignored:

- `WithTolerance(d time.Duration)` — sets the maximum allowed timestamp age (default `DefaultTolerance` = 5 minutes). `0` enforces explicit zero past tolerance; negative durations fail with `ErrInvalidTolerance`.
- `WithNow(t time.Time)` — pins the current time to `t.UTC()` for deterministic verification. Passing `time.Time{}` restores `time.Now`.
- `WithClock(fn func() time.Time)` — overrides the clock function. Passing `nil` restores `time.Now`.
- `WithAllowLegacy(allow bool)` — opts into body-only legacy signature fallback (`X-Webhook-Signature`, then `X-Stellar-Tags-Signature`) when timestamp-bound headers are not both present. Disabled (`false`) by default. If a timestamp header is present in legacy mode, its freshness is still enforced.
- `WithMaxBodyBytes(n int64)` — sets the maximum middleware request body size (default `DefaultMaxBodyBytes` = 1 MiB). Values `<= 0` fail with `ErrInvalidMaxBodyBytes`.
- `WithErrorHandler(fn ErrorHandler)` — overrides middleware responses for verification and body-read errors. Passing `nil` restores the default error handler.

## Error Model

Verification failures return `*VerificationError` with a canonical `Reason` matching the Node, Python, and PHP verifiers, and match sentinel errors via `errors.Is`:

| Reason Constant | Wire Value | Sentinel (`errors.Is`) |
|---|---|---|
| `ReasonMissingHeader` | `MISSING_HEADER` | `ErrMissingHeader` |
| `ReasonInvalidSignature` | `INVALID_SIGNATURE` | `ErrInvalidSignature` |
| `ReasonTimestampExpired` | `TIMESTAMP_EXPIRED` | `ErrTimestampExpired` |
| `ReasonTimestampTooFarInFuture` | `TIMESTAMP_TOO_FAR_IN_FUTURE` | `ErrTimestampTooFarInFuture` |
| `ReasonInvalidPayload` | `INVALID_PAYLOAD` | `ErrInvalidPayload` |

Configuration errors (`ErrEmptySecret`, `ErrInvalidTolerance`, `ErrInvalidMaxBodyBytes`) are returned directly by `Verify` (not wrapped in `*VerificationError`). In `Middleware`, invalid configuration fails closed on every request with HTTP `500 Internal Server Error` and never invokes the downstream handler.

Default `Middleware` HTTP status codes:

- `401 Unauthorized` — verification failure (`{"valid":false,"reason":"..."}`)
- `413 Request Entity Too Large` — request body exceeds `WithMaxBodyBytes`
- `400 Bad Request` — request body I/O read error
- `500 Internal Server Error` — invalid middleware configuration (fail-closed)

## Verification Specification

- **Timestamp-bound scheme (default):** `HMAC-SHA256(secret, Stellar-Timestamp + "." + rawBody)` encoded as 64-character hex and compared in constant time via `hmac.Equal`. The exact received timestamp header bytes and raw body bytes are used for HMAC calculation.
- **Timestamp freshness:** RFC 3339 timestamps with mandatory timezone (`Z`, `z`, or `±HH:MM`, optional fractional seconds). Timestamps older than `tolerance` (default 5 minutes) or more than 1 minute in the future (`DefaultFutureSkew`) are rejected.
- **Payload decoding:** Occurs only after cryptographic authentication succeeds. The body must be valid UTF-8 containing a single JSON object (`null`, arrays, primitives, malformed JSON, and trailing data are rejected).

## Development & Verification

```bash
cd sdks/go-webhook-verify
gofmt -l .
go test -v -race ./...
go vet ./...
go install honnef.co/go/tools/cmd/staticcheck@v0.8.2
staticcheck ./...
```
