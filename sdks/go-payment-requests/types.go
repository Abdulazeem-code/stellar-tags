package paymentrequests

import (
	"encoding/json"
	"strings"
	"time"
)

// Status represents the lifecycle state of a payment request.
type Status string

const (
	// StatusPending indicates the payment request is awaiting payment.
	StatusPending Status = "pending"
	// StatusPaid indicates the payment request has been settled on Stellar.
	StatusPaid Status = "paid"
	// StatusExpired indicates the payment request passed its expiry time unpaid.
	StatusExpired Status = "expired"
	// StatusCancelled indicates the payment request was cancelled by the merchant.
	StatusCancelled Status = "cancelled"
)

// MemoType represents the Stellar memo format attached to a payment request.
type MemoType string

const (
	// MemoTypeText is a UTF-8 text memo (up to 28 bytes).
	MemoTypeText MemoType = "text"
	// MemoTypeID is an unsigned 64-bit integer memo.
	MemoTypeID MemoType = "id"
	// MemoTypeHash is a 32-byte hex-encoded hash memo.
	MemoTypeHash MemoType = "hash"
)

// Signer signs SEP-53 ownership messages for authenticated payment request
// operations (Create and Cancel).
//
// Implementations must sign the SHA-256 digest of "Stellar Signed Message:\n" + message
// with the tag owner's Stellar Ed25519 keypair and return the base64-encoded
// signature alongside the Stellar public key (G...).
type Signer interface {
	Sign(message string) (signatureB64, address string, err error)
}

// SignerFunc is an adapter allowing an ordinary function to be used as a Signer.
type SignerFunc func(message string) (signatureB64, address string, err error)

// Sign calls f(message).
func (f SignerFunc) Sign(message string) (string, string, error) {
	return f(message)
}

// SigningMessage returns the canonical message signed to prove ownership of tag
// for payment request operations: "payment-request:<lowercase-tag>".
func SigningMessage(tag string) string {
	return "payment-request:" + strings.ToLower(strings.TrimSpace(tag))
}

// CreateParams defines the parameters for creating a new payment request.
type CreateParams struct {
	// Tag is the merchant's Stellar Tag (e.g. "alice*stellartags.xyz" or bare "alice").
	Tag string

	// Amount is the requested payment amount as a positive decimal string with
	// at most 7 decimal places (e.g. "25" or "12.5000000").
	Amount string

	// Asset is "XLM" (default if empty), "native", or "CODE:ISSUER".
	Asset string

	// Memo is an optional unique reference (max 28 chars for text memos).
	// When omitted, the server generates a random 20-character text memo.
	Memo string

	// MemoType is optional: "text" (default), "id", or "hash".
	MemoType MemoType

	// Description is an optional human-readable description (max 140 chars).
	Description string

	// ExpiresAt is an optional expiry timestamp (defaults to 24h on the server, max 30 days).
	ExpiresAt *time.Time

	// IdempotencyKey is an optional unique key (max 128 chars) sent in the
	// Idempotency-Key header. When empty, the client generates a random UUID v4.
	IdempotencyKey string
}

type createRequestBody struct {
	Tag         string   `json:"tag"`
	Amount      string   `json:"amount"`
	Asset       string   `json:"asset"`
	Memo        string   `json:"memo,omitempty"`
	MemoType    MemoType `json:"memoType,omitempty"`
	Description string   `json:"description,omitempty"`
	ExpiresAt   string   `json:"expiresAt,omitempty"`
}

func (p CreateParams) toRequestBody() createRequestBody {
	asset := strings.TrimSpace(p.Asset)
	if asset == "" {
		asset = "XLM"
	}

	body := createRequestBody{
		Tag:         strings.TrimSpace(p.Tag),
		Amount:      p.Amount,
		Asset:       asset,
		Memo:        p.Memo,
		MemoType:    p.MemoType,
		Description: p.Description,
	}
	if p.ExpiresAt != nil {
		body.ExpiresAt = p.ExpiresAt.UTC().Format(time.RFC3339)
	}
	return body
}

// PaymentRequest represents a Stellar Tags payment request returned by the API.
type PaymentRequest struct {
	ID              string     `json:"id"`
	Tag             string     `json:"tag"`
	Destination     string     `json:"destination"`
	Amount          string     `json:"amount"`
	Asset           string     `json:"asset"`
	MemoType        MemoType   `json:"memoType"`
	Memo            string     `json:"memo"`
	Description     *string    `json:"description"`
	Status          Status     `json:"status"`
	ExpiresAt       time.Time  `json:"expiresAt"`
	PaidAt          *time.Time `json:"paidAt"`
	TransactionHash *string    `json:"transactionHash"`
	CreatedAt       time.Time  `json:"createdAt"`
}

// CreateResponse is the payload returned by POST /payment-requests.
type CreateResponse struct {
	OK   bool           `json:"ok"`
	Data PaymentRequest `json:"data"`
	Link string         `json:"link"`
	SEP7 string         `json:"sep7"`
}

type paymentRequestEnvelope struct {
	OK   bool           `json:"ok"`
	Data PaymentRequest `json:"data"`
}

// FieldError describes a field-level validation failure returned by the API.
type FieldError struct {
	Field   string `json:"field"`
	Message string `json:"message"`
}

type apiErrorEnvelope struct {
	Success       bool `json:"success"`
	Error         *struct {
		Code    string          `json:"code"`
		Message string          `json:"message"`
		Details json.RawMessage `json:"details,omitempty"`
	} `json:"error,omitempty"`
	Errors        []FieldError `json:"errors,omitempty"`
	CorrelationID string       `json:"correlation_id,omitempty"`
	ReferenceID   string       `json:"reference_id,omitempty"`
}
