# Stellar Tags Go Payment Requests SDK

A Go client for creating, retrieving, and cancelling [Stellar Tags](https://stellar-tags.onrender.com) payment requests.

- **Zero external dependencies in the core package** (`sdks/go-payment-requests`).
- **Optional `keypairsigner` sub-module** (`sdks/go-payment-requests/keypairsigner`) implementing SEP-53 message signing via `github.com/stellar/go/keypair`.
- **Strict decimal string amounts** validated client-side to positive decimals with at most 7 fractional digits (Stellar stroop precision).
- **Structured error mapping** (`*APIError` with `errors.Is` support for `ErrNotFound`, `ErrUnauthenticated`, `ErrConflict`, `ErrValidationFailed`, `ErrRateLimited`, etc.).

## Requirements

- Go 1.22 or later (Go 1.24+ for the optional `keypairsigner` sub-module)

## Installation

Install the dependency-free core client:

```bash
go get github.com/Abdulazeem-code/stellar-tags/sdks/go-payment-requests
```

Optionally install the `keypairsigner` sub-package if you want to sign SEP-53 ownership messages directly with a Stellar secret seed:

```bash
go get github.com/Abdulazeem-code/stellar-tags/sdks/go-payment-requests/keypairsigner
```

## Invoice Example (Testnet)

Copy `.env.example` and fill in your testnet values (never use a mainnet secret):

```bash
cp .env.example .env
```

```go
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"time"

	paymentrequests "github.com/Abdulazeem-code/stellar-tags/sdks/go-payment-requests"
	"github.com/Abdulazeem-code/stellar-tags/sdks/go-payment-requests/keypairsigner"
)

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	// Load a throwaway Stellar TESTNET secret key from the environment.
	signer, err := keypairsigner.NewFromSecret(os.Getenv("STELLAR_MERCHANT_SECRET"))
	if err != nil {
		log.Fatalf("init signer: %v", err)
	}

	baseURL := os.Getenv("STELLAR_TAGS_API_URL")
	if baseURL == "" {
		baseURL = paymentrequests.DefaultBaseURL
	}
	client := paymentrequests.NewClient(paymentrequests.WithBaseURL(baseURL))

	expiresAt := time.Now().Add(24 * time.Hour)
	created, err := client.Create(ctx, paymentrequests.CreateParams{
		Tag:            os.Getenv("STELLAR_TAGS_MERCHANT_TAG"),
		Amount:         "25.50",
		Asset:          "XLM",
		Memo:           "invoice-1042",
		MemoType:       paymentrequests.MemoTypeText,
		Description:    "Invoice #1042 - Monthly subscription",
		ExpiresAt:      &expiresAt,
		IdempotencyKey: "invoice-1042-attempt-1",
	}, signer)
	if err != nil {
		var apiErr *paymentrequests.APIError
		if errors.As(err, &apiErr) {
			log.Fatalf("API error %d (%s): %s", apiErr.StatusCode, apiErr.Code, apiErr.Message)
		}
		log.Fatalf("create payment request: %v", err)
	}

	fmt.Printf("Created invoice %s (status=%s)\n", created.Data.ID, created.Data.Status)
	fmt.Printf("Pay link: %s\n", created.Link)
	fmt.Printf("SEP-7 URI: %s\n", created.SEP7)

	// Poll the invoice status.
	status, err := client.Get(ctx, created.Data.ID)
	if err != nil {
		log.Fatalf("get payment request: %v", err)
	}
	fmt.Printf("Current status: %s\n", status.Status)

	// Cancel the invoice if it is no longer needed.
	cancelled, err := client.Cancel(ctx, created.Data.ID, signer)
	if err != nil {
		if errors.Is(err, paymentrequests.ErrConflict) {
			log.Printf("invoice %s was already settled or closed", created.Data.ID)
			return
		}
		log.Fatalf("cancel payment request: %v", err)
	}
	fmt.Printf("Cancelled invoice %s (status=%s)\n", cancelled.ID, cancelled.Status)
}
```

## Custom Signer

Any type implementing `paymentrequests.Signer` can be passed to `Create` and `Cancel` (for example, an HSM, KMS, or remote signing service):

```go
type Signer interface {
	Sign(message string) (signatureB64, address string, err error)
}
```

`Create` and `Cancel` pass `payment-request:<lowercase-tag>` as `message`.

## Development & Verification

Run tests, `go vet`, and `staticcheck` for both the core module and the `keypairsigner` sub-module:

```bash
cd sdks/go-payment-requests
go test -v -race ./...
go vet ./...
staticcheck ./...

cd keypairsigner
go test -v -race ./...
go vet ./...
staticcheck ./...
```
