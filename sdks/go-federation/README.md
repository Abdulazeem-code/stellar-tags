# Stellar Tags Go Federation SDK

A dependency-free Go client for [Stellar Tags](https://stellar-tags.onrender.com) federation (`SEP-0002`), reverse address lookup, and `stellar.toml` (`SEP-0001`) discovery.

- `ResolveTag(ctx, tag)` calls `GET /federation?q=<tag>&type=name`.
- `LookupAddress(ctx, address)` calls `GET /lookup?address=<G...>`.
- `DiscoverFederationServer(ctx, domain)` fetches `/.well-known/stellar.toml` and returns `FEDERATION_SERVER`.
- Configurable base URL with `WithBaseURL` and HTTP client with `WithHTTPClient`.
- Standard library only. 404 responses match `errors.Is(err, federation.ErrNotFound)`, and non-2xx responses return a typed `*federation.APIError`.

## Requirements

- Go 1.22 or later

## Installation

From this repository:

```bash
go get github.com/Abdulazeem-code/stellar-tags/sdks/go-federation
```

## Usage

Copy `.env.example` and fill in your testnet values if you want to override the defaults:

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

	federation "github.com/Abdulazeem-code/stellar-tags/sdks/go-federation"
)

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	baseURL := os.Getenv("STELLAR_TAGS_API_URL")
	if baseURL == "" {
		baseURL = federation.DefaultBaseURL
	}
	client := federation.NewClient(federation.WithBaseURL(baseURL))

	// 1. Discover FEDERATION_SERVER from a domain's stellar.toml.
	domain := os.Getenv("STELLAR_TAGS_DOMAIN")
	if domain == "" {
		domain = "stellar-tags.onrender.com"
	}
	server, err := client.DiscoverFederationServer(ctx, domain)
	if err != nil {
		log.Fatalf("discover federation server: %v", err)
	}
	fmt.Println("Federation server:", server)

	// 2. Resolve a Stellar Tag.
	record, err := client.ResolveTag(ctx, "alice*stellartags.xyz")
	if errors.Is(err, federation.ErrNotFound) {
		fmt.Println("Tag is not registered")
	} else if err != nil {
		var apiErr *federation.APIError
		if errors.As(err, &apiErr) {
			log.Fatalf("API error %d (%s): %s", apiErr.StatusCode, apiErr.Code, apiErr.Message)
		}
		log.Fatalf("resolve tag: %v", err)
	} else {
		fmt.Printf("%s -> %s\n", record.StellarAddress, record.AccountID)
	}

	// 3. Look up the primary tag for a Stellar address.
	lookup, err := client.LookupAddress(ctx, "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7")
	if err != nil {
		log.Fatalf("lookup address: %v", err)
	}
	fmt.Println("Primary tag:", lookup.Username)
}
```

## Custom HTTP client

```go
client := federation.NewClient(
	federation.WithBaseURL("http://localhost:5000/api/v1"),
	federation.WithHTTPClient(&http.Client{Timeout: 5 * time.Second}),
)
```

A `nil` client or empty base URL is ignored and the default is kept.

## Development & Verification

```bash
cd sdks/go-federation
go test -v -race ./...
go vet ./...
go install honnef.co/go/tools/cmd/staticcheck@latest
staticcheck ./...
```

`example_test.go` contains a runnable example that starts a local `httptest.Server` and runs as part of `go test`.
