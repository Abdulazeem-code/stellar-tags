package paymentrequests

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const (
	testAddress = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7"
	testSigB64  = "c2lnbmF0dXJlLWJ5dGVz"
)

func TestCreate_ExactRequestAndResponse(t *testing.T) {
	expires := time.Date(2026, 12, 25, 12, 0, 0, 0, time.UTC)

	var signedMsg string
	signer := SignerFunc(func(msg string) (string, string, error) {
		signedMsg = msg
		return testSigB64, testAddress, nil
	})

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			t.Errorf("method = %q, want POST", r.Method)
		}
		if r.URL.Path != "/payment-requests" {
			t.Errorf("path = %q, want /payment-requests", r.URL.Path)
		}
		if got := r.Header.Get("Content-Type"); got != "application/json" {
			t.Errorf("Content-Type = %q, want application/json", got)
		}
		if got := r.Header.Get("Accept"); got != "application/json" {
			t.Errorf("Accept = %q, want application/json", got)
		}
		if got := r.Header.Get("Idempotency-Key"); got != "inv-42-idem" {
			t.Errorf("Idempotency-Key = %q, want inv-42-idem", got)
		}
		if got := r.Header.Get("X-Stellar-Signature"); got != testSigB64 {
			t.Errorf("X-Stellar-Signature = %q, want %q", got, testSigB64)
		}
		if got := r.Header.Get("X-Stellar-Signer"); got != testAddress {
			t.Errorf("X-Stellar-Signer = %q, want %q", got, testAddress)
		}

		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatalf("decode body: %v", err)
		}

		wantBody := map[string]any{
			"tag":         "Alice*StellarTags.xyz",
			"amount":      "25.1250000",
			"asset":       "XLM",
			"memo":        "invoice-42",
			"memoType":    "text",
			"description": "Order #42",
			"expiresAt":   "2026-12-25T12:00:00Z",
		}
		if len(body) != len(wantBody) {
			t.Errorf("body keys count = %d (%v), want %d (%v)", len(body), body, len(wantBody), wantBody)
		}
		for k, wantV := range wantBody {
			if body[k] != wantV {
				t.Errorf("body[%q] = %#v, want %#v", k, body[k], wantV)
			}
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{
			"ok": true,
			"data": {
				"id": "pr-123",
				"tag": "alice*stellartags.xyz",
				"destination": "` + testAddress + `",
				"amount": "25.1250000",
				"asset": "XLM",
				"memoType": "text",
				"memo": "invoice-42",
				"description": "Order #42",
				"status": "pending",
				"expiresAt": "2026-12-25T12:00:00.000Z",
				"paidAt": null,
				"transactionHash": null,
				"createdAt": "2026-12-24T12:00:00.000Z"
			},
			"link": "https://stellar-tags.onrender.com/pay/alice?amount=25.1250000&memo=invoice-42&requestId=pr-123",
			"sep7": "web+stellar:pay?destination=` + testAddress + `&amount=25.1250000&memo=invoice-42&memo_type=MEMO_TEXT"
		}`))
	}))
	defer srv.Close()

	client := NewClient(WithBaseURL(srv.URL))
	resp, err := client.Create(context.Background(), CreateParams{
		Tag:            "Alice*StellarTags.xyz",
		Amount:         "25.1250000",
		Memo:           "invoice-42",
		MemoType:       MemoTypeText,
		Description:    "Order #42",
		ExpiresAt:      &expires,
		IdempotencyKey: "inv-42-idem",
	}, signer)
	if err != nil {
		t.Fatalf("Create returned error: %v", err)
	}

	if signedMsg != "payment-request:alice*stellartags.xyz" {
		t.Errorf("signed message = %q, want %q", signedMsg, "payment-request:alice*stellartags.xyz")
	}
	if !resp.OK {
		t.Errorf("resp.OK = false, want true")
	}
	if resp.Data.ID != "pr-123" || resp.Data.Status != StatusPending {
		t.Errorf("unexpected data: %+v", resp.Data)
	}
	if resp.Data.Description == nil || *resp.Data.Description != "Order #42" {
		t.Errorf("unexpected description: %v", resp.Data.Description)
	}
	if !strings.Contains(resp.Link, "requestId=pr-123") {
		t.Errorf("unexpected link: %q", resp.Link)
	}
	if !strings.HasPrefix(resp.SEP7, "web+stellar:pay?") {
		t.Errorf("unexpected sep7: %q", resp.SEP7)
	}
}

func TestCreate_AutoGeneratesIdempotencyKey(t *testing.T) {
	var gotKey string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotKey = r.Header.Get("Idempotency-Key")
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"ok":true,"data":{"id":"pr-1","tag":"alice*stellartags.xyz","status":"pending"}}`))
	}))
	defer srv.Close()

	client := NewClient(WithBaseURL(srv.URL))
	signer := SignerFunc(func(string) (string, string, error) {
		return testSigB64, testAddress, nil
	})

	if _, err := client.Create(context.Background(), CreateParams{
		Tag:    "alice*stellartags.xyz",
		Amount: "10",
	}, signer); err != nil {
		t.Fatalf("Create returned error: %v", err)
	}

	if len(gotKey) != 36 || strings.Count(gotKey, "-") != 4 {
		t.Errorf("expected UUID v4 Idempotency-Key, got %q", gotKey)
	}
}

func TestCreate_RejectsInvalidInputClientSide(t *testing.T) {
	called := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()

	client := NewClient(WithBaseURL(srv.URL))
	signer := SignerFunc(func(string) (string, string, error) {
		return testSigB64, testAddress, nil
	})

	if _, err := client.Create(context.Background(), CreateParams{Tag: "alice", Amount: "1.12345678"}, signer); !errors.Is(err, ErrInvalidAmount) {
		t.Fatalf("expected ErrInvalidAmount, got %v", err)
	}
	if _, err := client.Create(context.Background(), CreateParams{Tag: "alice", Amount: "5"}, nil); !errors.Is(err, ErrMissingSigner) {
		t.Fatalf("expected ErrMissingSigner, got %v", err)
	}
	if called {
		t.Fatalf("server should not have been called on client-side validation failure")
	}
}

func TestGet_ExactRequestAndResponse(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			t.Errorf("method = %q, want GET", r.Method)
		}
		if r.URL.Path != "/payment-requests/pr-paid-1" {
			t.Errorf("path = %q, want /payment-requests/pr-paid-1", r.URL.Path)
		}
		if got := r.Header.Get("Accept"); got != "application/json" {
			t.Errorf("Accept = %q, want application/json", got)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"ok": true,
			"data": {
				"id": "pr-paid-1",
				"tag": "alice*stellartags.xyz",
				"destination": "` + testAddress + `",
				"amount": "5",
				"asset": "XLM",
				"memoType": "text",
				"memo": "inv-1",
				"description": null,
				"status": "paid",
				"expiresAt": "2026-12-25T12:00:00.000Z",
				"paidAt": "2026-12-24T12:05:00.000Z",
				"transactionHash": "3389e9f0abc123",
				"createdAt": "2026-12-24T12:00:00.000Z"
			}
		}`))
	}))
	defer srv.Close()

	client := NewClient(WithBaseURL(srv.URL + "/"))
	pr, err := client.Get(context.Background(), "pr-paid-1")
	if err != nil {
		t.Fatalf("Get returned error: %v", err)
	}
	if pr.ID != "pr-paid-1" || pr.Status != StatusPaid {
		t.Fatalf("unexpected payment request: %+v", pr)
	}
	if pr.PaidAt == nil || pr.PaidAt.UTC().Format(time.RFC3339) != "2026-12-24T12:05:00Z" {
		t.Errorf("unexpected PaidAt: %v", pr.PaidAt)
	}
	if pr.TransactionHash == nil || *pr.TransactionHash != "3389e9f0abc123" {
		t.Errorf("unexpected TransactionHash: %v", pr.TransactionHash)
	}
}

func TestCancel_FetchesTagSignsAndCancels(t *testing.T) {
	var calls []string
	var signedMsg string

	signer := SignerFunc(func(msg string) (string, string, error) {
		signedMsg = msg
		return testSigB64, testAddress, nil
	})

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls = append(calls, r.Method+" "+r.URL.Path)
		w.Header().Set("Content-Type", "application/json")

		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/payment-requests/pr-99":
			_, _ = w.Write([]byte(`{
				"ok": true,
				"data": {
					"id": "pr-99",
					"tag": "alice*stellartags.xyz",
					"status": "pending"
				}
			}`))
		case r.Method == http.MethodPost && r.URL.Path == "/payment-requests/pr-99/cancel":
			if got := r.Header.Get("X-Stellar-Signature"); got != testSigB64 {
				t.Errorf("X-Stellar-Signature = %q, want %q", got, testSigB64)
			}
			if got := r.Header.Get("X-Stellar-Signer"); got != testAddress {
				t.Errorf("X-Stellar-Signer = %q, want %q", got, testAddress)
			}
			_, _ = w.Write([]byte(`{
				"ok": true,
				"data": {
					"id": "pr-99",
					"tag": "alice*stellartags.xyz",
					"status": "cancelled"
				}
			}`))
		default:
			t.Fatalf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
	}))
	defer srv.Close()

	client := NewClient(WithBaseURL(srv.URL))
	pr, err := client.Cancel(context.Background(), "pr-99", signer)
	if err != nil {
		t.Fatalf("Cancel returned error: %v", err)
	}
	if len(calls) != 2 || calls[0] != "GET /payment-requests/pr-99" || calls[1] != "POST /payment-requests/pr-99/cancel" {
		t.Errorf("unexpected call sequence: %v", calls)
	}
	if signedMsg != "payment-request:alice*stellartags.xyz" {
		t.Errorf("signed message = %q, want payment-request:alice*stellartags.xyz", signedMsg)
	}
	if pr.Status != StatusCancelled {
		t.Errorf("status = %q, want cancelled", pr.Status)
	}
}

func TestErrorMapping(t *testing.T) {
	tests := []struct {
		name           string
		status         int
		body           string
		wantCode       string
		wantMessage    string
		wantSentinel   error
		wantDetailsLen int
		wantCorrID     string
		wantRefID      string
	}{
		{
			name:         "401 unauthenticated",
			status:       http.StatusUnauthorized,
			body:         `{"success":false,"error":{"code":"UNAUTHENTICATED","message":"Signature verification failed"},"correlation_id":"corr-1"}`,
			wantCode:     ErrCodeUnauthenticated,
			wantMessage:  "Signature verification failed",
			wantSentinel: ErrUnauthenticated,
			wantCorrID:   "corr-1",
		},
		{
			name:         "404 not found",
			status:       http.StatusNotFound,
			body:         `{"success":false,"error":{"code":"NOT_FOUND","message":"Payment request not found"},"correlation_id":"corr-2"}`,
			wantCode:     ErrCodeNotFound,
			wantMessage:  "Payment request not found",
			wantSentinel: ErrNotFound,
			wantCorrID:   "corr-2",
		},
		{
			name:         "409 conflict",
			status:       http.StatusConflict,
			body:         `{"success":false,"error":{"code":"CONFLICT","message":"Cannot cancel a paid payment request"}}`,
			wantCode:     ErrCodeConflict,
			wantMessage:  "Cannot cancel a paid payment request",
			wantSentinel: ErrConflict,
		},
		{
			name:           "422 validation failed with details",
			status:         http.StatusUnprocessableEntity,
			body:           `{"success":false,"error":{"code":"VALIDATION_FAILED","message":"Invalid request body","details":[{"field":"amount","message":"amount is invalid"}]}}`,
			wantCode:       ErrCodeValidationFailed,
			wantMessage:    "Invalid request body",
			wantSentinel:   ErrValidationFailed,
			wantDetailsLen: 1,
		},
		{
			name:           "422 schema errors array format",
			status:         http.StatusUnprocessableEntity,
			body:           `{"success":false,"errors":[{"field":"memo","message":"memo too long"}]}`,
			wantCode:       ErrCodeValidationFailed,
			wantMessage:    "memo too long",
			wantSentinel:   ErrValidationFailed,
			wantDetailsLen: 1,
		},
		{
			name:         "429 rate limited",
			status:       http.StatusTooManyRequests,
			body:         `{"success":false,"error":{"code":"RATE_LIMITED","message":"Too many requests"}}`,
			wantCode:     ErrCodeRateLimited,
			wantMessage:  "Too many requests",
			wantSentinel: ErrRateLimited,
		},
		{
			name:         "500 internal error with reference_id",
			status:       http.StatusInternalServerError,
			body:         `{"success":false,"error":{"code":"INTERNAL_ERROR","message":"Internal server error"},"correlation_id":"corr-5","reference_id":"ref-5"}`,
			wantCode:     ErrCodeInternalError,
			wantMessage:  "Internal server error",
			wantSentinel: ErrServerError,
			wantCorrID:   "corr-5",
			wantRefID:    "ref-5",
		},
		{
			name:         "502 non-json gateway error",
			status:       http.StatusBadGateway,
			body:         `<html>Bad Gateway</html>`,
			wantCode:     "",
			wantMessage:  "Bad Gateway",
			wantSentinel: ErrServerError,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer srv.Close()

			client := NewClient(WithBaseURL(srv.URL))
			_, err := client.Get(context.Background(), "pr-1")
			if err == nil {
				t.Fatalf("expected error, got nil")
			}

			var apiErr *APIError
			if !errors.As(err, &apiErr) {
				t.Fatalf("expected *APIError, got %T: %v", err, err)
			}
			if apiErr.StatusCode != tc.status {
				t.Errorf("StatusCode = %d, want %d", apiErr.StatusCode, tc.status)
			}
			if apiErr.Code != tc.wantCode {
				t.Errorf("Code = %q, want %q", apiErr.Code, tc.wantCode)
			}
			if apiErr.Message != tc.wantMessage {
				t.Errorf("Message = %q, want %q", apiErr.Message, tc.wantMessage)
			}
			if !errors.Is(err, tc.wantSentinel) {
				t.Errorf("errors.Is(%v, %v) = false, want true", err, tc.wantSentinel)
			}
			if len(apiErr.Details) != tc.wantDetailsLen {
				t.Errorf("len(Details) = %d, want %d", len(apiErr.Details), tc.wantDetailsLen)
			}
			if apiErr.CorrelationID != tc.wantCorrID {
				t.Errorf("CorrelationID = %q, want %q", apiErr.CorrelationID, tc.wantCorrID)
			}
			if apiErr.ReferenceID != tc.wantRefID {
				t.Errorf("ReferenceID = %q, want %q", apiErr.ReferenceID, tc.wantRefID)
			}
		})
	}
}
