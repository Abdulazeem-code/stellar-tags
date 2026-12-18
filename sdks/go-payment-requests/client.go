// Package paymentrequests provides a dependency-free Go client for the
// Stellar Tags Payment Requests API.
package paymentrequests

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// DefaultBaseURL is the public Stellar Tags testnet API base URL.
const DefaultBaseURL = "https://stellar-tags.onrender.com/api/v1"

const (
	defaultHTTPTimeout = 30 * time.Second
	maxErrorBodyBytes  = 1 << 20 // 1 MiB safety bound for reading error responses
)

// Client communicates with the Stellar Tags Payment Requests API.
type Client struct {
	baseURL      string
	httpClient   *http.Client
	idempKeyFunc func() (string, error)
}

// Option configures a Client created with NewClient.
type Option func(*Client)

// WithBaseURL overrides the default API base URL.
// Trailing slashes are trimmed automatically.
func WithBaseURL(baseURL string) Option {
	return func(c *Client) {
		trimmed := strings.TrimRight(strings.TrimSpace(baseURL), "/")
		if trimmed != "" {
			c.baseURL = trimmed
		}
	}
}

// WithHTTPClient overrides the default *http.Client used for API requests.
func WithHTTPClient(hc *http.Client) Option {
	return func(c *Client) {
		if hc != nil {
			c.httpClient = hc
		}
	}
}

// WithIdempotencyKeyGenerator overrides the random UUID v4 generator used when
// CreateParams.IdempotencyKey is empty.
func WithIdempotencyKeyGenerator(fn func() (string, error)) Option {
	return func(c *Client) {
		if fn != nil {
			c.idempKeyFunc = fn
		}
	}
}

// NewClient creates a new Stellar Tags Payment Requests API client.
func NewClient(opts ...Option) *Client {
	c := &Client{
		baseURL: DefaultBaseURL,
		httpClient: &http.Client{
			Timeout: defaultHTTPTimeout,
		},
		idempKeyFunc: generateUUIDv4,
	}
	for _, opt := range opts {
		if opt != nil {
			opt(c)
		}
	}
	return c
}

// Create creates a new pending payment request on the Stellar Tags server.
//
// It validates params (including the 7-decimal amount format), signs
// "payment-request:<lowercase-tag>" via signer, and sends POST /payment-requests
// with Idempotency-Key, X-Stellar-Signature, and X-Stellar-Signer headers.
func (c *Client) Create(ctx context.Context, params CreateParams, signer Signer) (*CreateResponse, error) {
	if signer == nil {
		return nil, ErrMissingSigner
	}
	if err := ValidateCreateParams(params); err != nil {
		return nil, err
	}

	idempKey := params.IdempotencyKey
	if idempKey == "" {
		var err error
		idempKey, err = c.idempKeyFunc()
		if err != nil {
			return nil, fmt.Errorf("paymentrequests: generate idempotency key: %w", err)
		}
	}

	sigB64, address, err := signer.Sign(SigningMessage(params.Tag))
	if err != nil {
		return nil, fmt.Errorf("paymentrequests: sign create request: %w", err)
	}
	if strings.TrimSpace(sigB64) == "" {
		return nil, fmt.Errorf("%w: signer returned empty signature", ErrInvalidParams)
	}

	payload, err := json.Marshal(params.toRequestBody())
	if err != nil {
		return nil, fmt.Errorf("paymentrequests: marshal create body: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/payment-requests", bytes.NewReader(payload))
	if err != nil {
		return nil, fmt.Errorf("paymentrequests: build create request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Idempotency-Key", idempKey)
	req.Header.Set("X-Stellar-Signature", sigB64)
	if address != "" {
		req.Header.Set("X-Stellar-Signer", address)
	}

	var out CreateResponse
	if err := c.doJSON(req, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// Get retrieves a payment request by its ID via GET /payment-requests/:id.
func (c *Client) Get(ctx context.Context, id string) (*PaymentRequest, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return nil, fmt.Errorf("%w: id is required", ErrInvalidParams)
	}

	endpoint := c.baseURL + "/payment-requests/" + url.PathEscape(id)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, fmt.Errorf("paymentrequests: build get request: %w", err)
	}
	req.Header.Set("Accept", "application/json")

	var env paymentRequestEnvelope
	if err := c.doJSON(req, &env); err != nil {
		return nil, err
	}
	return &env.Data, nil
}

// Cancel cancels a pending payment request by its ID.
//
// Because the server requires a SEP-53 signature over "payment-request:<tag>",
// Cancel first calls Get(ctx, id) to resolve the request's tag, then signs and
// submits POST /payment-requests/:id/cancel. Callers that already hold the tag
// may use CancelWithTag to avoid the extra round-trip.
func (c *Client) Cancel(ctx context.Context, id string, signer Signer) (*PaymentRequest, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return nil, fmt.Errorf("%w: id is required", ErrInvalidParams)
	}
	if signer == nil {
		return nil, ErrMissingSigner
	}

	existing, err := c.Get(ctx, id)
	if err != nil {
		return nil, err
	}
	return c.CancelWithTag(ctx, id, existing.Tag, signer)
}

// CancelWithTag cancels a pending payment request when the request's tag is
// already known, skipping the initial GET lookup performed by Cancel.
func (c *Client) CancelWithTag(ctx context.Context, id, tag string, signer Signer) (*PaymentRequest, error) {
	id = strings.TrimSpace(id)
	tag = strings.TrimSpace(tag)
	if id == "" {
		return nil, fmt.Errorf("%w: id is required", ErrInvalidParams)
	}
	if tag == "" {
		return nil, fmt.Errorf("%w: tag is required", ErrInvalidParams)
	}
	if signer == nil {
		return nil, ErrMissingSigner
	}

	sigB64, address, err := signer.Sign(SigningMessage(tag))
	if err != nil {
		return nil, fmt.Errorf("paymentrequests: sign cancel request: %w", err)
	}
	if strings.TrimSpace(sigB64) == "" {
		return nil, fmt.Errorf("%w: signer returned empty signature", ErrInvalidParams)
	}

	endpoint := c.baseURL + "/payment-requests/" + url.PathEscape(id) + "/cancel"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, nil)
	if err != nil {
		return nil, fmt.Errorf("paymentrequests: build cancel request: %w", err)
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Stellar-Signature", sigB64)
	if address != "" {
		req.Header.Set("X-Stellar-Signer", address)
	}

	var env paymentRequestEnvelope
	if err := c.doJSON(req, &env); err != nil {
		return nil, err
	}
	return &env.Data, nil
}

func (c *Client) doJSON(req *http.Request, dst any) error {
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("paymentrequests: http request failed: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxErrorBodyBytes))
	if err != nil {
		return fmt.Errorf("paymentrequests: read response body: %w", err)
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return parseAPIError(resp.StatusCode, body)
	}

	if dst != nil && len(body) > 0 {
		if err := json.Unmarshal(body, dst); err != nil {
			return fmt.Errorf("paymentrequests: decode response: %w", err)
		}
	}
	return nil
}

// generateUUIDv4 generates a random RFC 4122 version 4 UUID using crypto/rand.
func generateUUIDv4() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[6] = (b[6] & 0x0f) | 0x40 // version 4
	b[8] = (b[8] & 0x3f) | 0x80 // variant RFC 4122
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x",
		b[0:4], b[4:6], b[6:8], b[8:10], b[10:16]), nil
}
