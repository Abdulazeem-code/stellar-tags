package webhookverify_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	webhookverify "github.com/Abdulazeem-code/stellar-tags/sdks/go-webhook-verify"
)

type failingReader struct{}

func (failingReader) Read([]byte) (int, error) {
	return 0, errors.New("simulated read error")
}

func (failingReader) Close() error {
	return nil
}

func decodeErrorJSON(t *testing.T, body []byte) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(body, &m); err != nil {
		t.Fatalf("failed to decode JSON error response %q: %v", string(body), err)
	}
	return m
}

func TestMiddlewareHappyPath(t *testing.T) {
	var (
		called          bool
		capturedPayload *webhookverify.Payload
		capturedRaw     []byte
		restoredEvent   struct {
			Event string `json:"event"`
			ID    string `json:"id"`
		}
	)

	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true

		payload, ok := webhookverify.PayloadFromContext(r.Context())
		if !ok || payload == nil {
			t.Fatal("PayloadFromContext returned missing payload")
		}
		capturedPayload = payload

		raw1, ok := webhookverify.RawBodyFromContext(r.Context())
		if !ok {
			t.Fatal("RawBodyFromContext returned missing raw body")
		}
		capturedRaw = bytes.Clone(raw1)
		// Mutate returned copy and ensure a second call still sees original bytes.
		if len(raw1) > 0 {
			raw1[0] = 'X'
		}
		raw2, ok := webhookverify.RawBodyFromContext(r.Context())
		if !ok || !bytes.Equal(raw2, testBody) {
			t.Fatalf("RawBodyFromContext was affected by caller mutation: got %q, want %q", raw2, testBody)
		}

		// Verify r.Body was restored for downstream handlers.
		bodyBytes, err := io.ReadAll(r.Body)
		if err != nil {
			t.Fatalf("reading restored r.Body failed: %v", err)
		}
		if !bytes.Equal(bodyBytes, testBody) {
			t.Fatalf("restored r.Body = %q, want %q", bodyBytes, testBody)
		}
		if err := json.Unmarshal(bodyBytes, &restoredEvent); err != nil {
			t.Fatalf("decoding restored r.Body failed: %v", err)
		}

		w.WriteHeader(http.StatusOK)
	})

	handler := webhookverify.Middleware(
		testSecret,
		webhookverify.WithNow(testNow),
	)(next)

	req := httptest.NewRequest(http.MethodPost, "/webhooks/stellar-tags", bytes.NewReader(testBody))
	req.Header.Set(webhookverify.HeaderTimestamp, testTimestamp)
	req.Header.Set(webhookverify.HeaderSignature, testKnownBoundSignature)

	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body: %s)", rec.Code, rec.Body.String())
	}
	if !called {
		t.Fatal("downstream handler was not called")
	}
	if (*capturedPayload)["event"] != "payment.received" || (*capturedPayload)["id"] != "evt_123" {
		t.Fatalf("unexpected context payload: %#v", *capturedPayload)
	}
	if !bytes.Equal(capturedRaw, testBody) {
		t.Fatalf("context raw body = %q, want %q", capturedRaw, testBody)
	}
	if restoredEvent.Event != "payment.received" || restoredEvent.ID != "evt_123" {
		t.Fatalf("unexpected decoded restored body: %+v", restoredEvent)
	}
}

func TestMiddlewareVerificationFailures(t *testing.T) {
	cases := []struct {
		name       string
		body       []byte
		headers    http.Header
		wantReason webhookverify.Reason
	}{
		{
			name:       "missing headers",
			body:       testBody,
			headers:    http.Header{},
			wantReason: webhookverify.ReasonMissingHeader,
		},
		{
			name: "invalid signature",
			body: testBody,
			headers: http.Header{
				webhookverify.HeaderTimestamp: {testTimestamp},
				webhookverify.HeaderSignature: {strings.Repeat("0", 64)},
			},
			wantReason: webhookverify.ReasonInvalidSignature,
		},
		{
			name:       "expired timestamp",
			body:       testBody,
			headers:    makeBoundHeaders(testBody, testNow.Add(-6*time.Minute).Format(time.RFC3339Nano), testSecret),
			wantReason: webhookverify.ReasonTimestampExpired,
		},
		{
			name:       "future timestamp",
			body:       testBody,
			headers:    makeBoundHeaders(testBody, testNow.Add(2*time.Minute).Format(time.RFC3339Nano), testSecret),
			wantReason: webhookverify.ReasonTimestampTooFarInFuture,
		},
		{
			name:       "invalid payload",
			body:       []byte("null"),
			headers:    makeBoundHeaders([]byte("null"), testTimestamp, testSecret),
			wantReason: webhookverify.ReasonInvalidPayload,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			called := false
			next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				called = true
				w.WriteHeader(http.StatusOK)
			})

			handler := webhookverify.Middleware(testSecret, webhookverify.WithNow(testNow))(next)
			req := httptest.NewRequest(http.MethodPost, "/webhooks/stellar-tags", bytes.NewReader(tc.body))
			for k, vals := range tc.headers {
				for _, v := range vals {
					req.Header.Add(k, v)
				}
			}

			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)

			if called {
				t.Fatal("downstream handler must not be called on verification failure")
			}
			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("status = %d, want 401", rec.Code)
			}
			if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
				t.Errorf("Content-Type = %q, want application/json", ct)
			}
			resp := decodeErrorJSON(t, rec.Body.Bytes())
			if resp["valid"] != false {
				t.Errorf("resp[valid] = %v, want false", resp["valid"])
			}
			if resp["reason"] != string(tc.wantReason) {
				t.Errorf("resp[reason] = %v, want %q", resp["reason"], tc.wantReason)
			}
		})
	}
}

func TestMiddlewareInvalidConfigFailsClosed(t *testing.T) {
	cases := []struct {
		name   string
		secret string
		opts   []webhookverify.Option
	}{
		{
			name:   "empty secret",
			secret: "",
		},
		{
			name:   "negative tolerance",
			secret: testSecret,
			opts:   []webhookverify.Option{webhookverify.WithTolerance(-time.Second)},
		},
		{
			name:   "zero max body bytes",
			secret: testSecret,
			opts:   []webhookverify.Option{webhookverify.WithMaxBodyBytes(0)},
		},
		{
			name:   "negative max body bytes",
			secret: testSecret,
			opts:   []webhookverify.Option{webhookverify.WithMaxBodyBytes(-128)},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			nextCalled := false
			customErrCalled := false

			opts := append([]webhookverify.Option{
				webhookverify.WithNow(testNow),
				webhookverify.WithErrorHandler(func(w http.ResponseWriter, _ *http.Request, _ error) {
					customErrCalled = true
					w.WriteHeader(http.StatusTeapot)
				}),
			}, tc.opts...)

			handler := webhookverify.Middleware(tc.secret, opts...)(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				nextCalled = true
				w.WriteHeader(http.StatusOK)
			}))

			req := httptest.NewRequest(http.MethodPost, "/webhooks/stellar-tags", bytes.NewReader(testBody))
			req.Header.Set(webhookverify.HeaderTimestamp, testTimestamp)
			req.Header.Set(webhookverify.HeaderSignature, testKnownBoundSignature)

			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)

			if nextCalled {
				t.Fatal("downstream handler must not be called on invalid middleware config")
			}
			if customErrCalled {
				t.Fatal("custom error handler must not override fail-closed 500 on invalid config")
			}
			if rec.Code != http.StatusInternalServerError {
				t.Fatalf("status = %d, want 500", rec.Code)
			}
			if strings.Contains(rec.Body.String(), testSecret) {
				t.Fatal("response leaked webhook secret")
			}
			resp := decodeErrorJSON(t, rec.Body.Bytes())
			if resp["valid"] != false || resp["error"] != "INTERNAL_ERROR" {
				t.Fatalf("unexpected error response: %#v", resp)
			}
		})
	}
}

func TestMiddlewareBodyLimitsAndReadErrors(t *testing.T) {
	t.Run("rejects oversized body with 413", func(t *testing.T) {
		called := false
		handler := webhookverify.Middleware(
			testSecret,
			webhookverify.WithNow(testNow),
			webhookverify.WithMaxBodyBytes(16),
		)(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			called = true
			w.WriteHeader(http.StatusOK)
		}))

		largeBody := []byte(`{"event":"payment.received","padding":"0123456789abcdef"}`)
		req := httptest.NewRequest(http.MethodPost, "/webhooks/stellar-tags", bytes.NewReader(largeBody))
		headers := makeBoundHeaders(largeBody, testTimestamp, testSecret)
		req.Header = headers

		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)

		if called {
			t.Fatal("downstream handler must not be called on oversized body")
		}
		if rec.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("status = %d, want 413", rec.Code)
		}
		resp := decodeErrorJSON(t, rec.Body.Bytes())
		if resp["reason"] != string(webhookverify.ReasonInvalidPayload) {
			t.Fatalf("resp[reason] = %v, want INVALID_PAYLOAD", resp["reason"])
		}
	})

	t.Run("handles body read error with 400", func(t *testing.T) {
		called := false
		handler := webhookverify.Middleware(
			testSecret,
			webhookverify.WithNow(testNow),
		)(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			called = true
			w.WriteHeader(http.StatusOK)
		}))

		req := httptest.NewRequest(http.MethodPost, "/webhooks/stellar-tags", failingReader{})
		req.Header.Set(webhookverify.HeaderTimestamp, testTimestamp)
		req.Header.Set(webhookverify.HeaderSignature, testKnownBoundSignature)

		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)

		if called {
			t.Fatal("downstream handler must not be called on read error")
		}
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want 400", rec.Code)
		}
	})

	t.Run("handles nil request body safely", func(t *testing.T) {
		handler := webhookverify.Middleware(
			testSecret,
			webhookverify.WithNow(testNow),
		)(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusOK)
		}))

		req := httptest.NewRequest(http.MethodPost, "/webhooks/stellar-tags", nil)
		req.Body = nil

		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)

		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec.Code)
		}
		resp := decodeErrorJSON(t, rec.Body.Bytes())
		if resp["reason"] != string(webhookverify.ReasonMissingHeader) {
			t.Fatalf("resp[reason] = %v, want MISSING_HEADER", resp["reason"])
		}
	})
}

func TestMiddlewareOptions(t *testing.T) {
	t.Run("legacy opt-in works through middleware", func(t *testing.T) {
		called := false
		handler := webhookverify.Middleware(
			testSecret,
			nil,
			webhookverify.WithNow(testNow),
			webhookverify.WithAllowLegacy(true),
		)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			called = true
			payload, ok := webhookverify.PayloadFromContext(r.Context())
			if !ok || (*payload)["id"] != "evt_123" {
				t.Fatalf("unexpected context payload: %#v", payload)
			}
			w.WriteHeader(http.StatusNoContent)
		}))

		req := httptest.NewRequest(http.MethodPost, "/webhooks/stellar-tags", bytes.NewReader(testBody))
		req.Header.Set(webhookverify.HeaderLegacySignature, testKnownLegacySignature)

		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)

		if !called || rec.Code != http.StatusNoContent {
			t.Fatalf("called=%v status=%d, want called=true status=204", called, rec.Code)
		}
	})

	t.Run("custom error handler and WithErrorHandler(nil) restore default", func(t *testing.T) {
		var seenErr error
		custom := webhookverify.Middleware(
			testSecret,
			webhookverify.WithNow(testNow),
			webhookverify.WithErrorHandler(func(w http.ResponseWriter, _ *http.Request, err error) {
				seenErr = err
				w.WriteHeader(http.StatusForbidden)
			}),
		)(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusOK)
		}))

		req := httptest.NewRequest(http.MethodPost, "/webhooks/stellar-tags", bytes.NewReader(testBody))
		rec := httptest.NewRecorder()
		custom.ServeHTTP(rec, req)

		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want 403", rec.Code)
		}
		if !errors.Is(seenErr, webhookverify.ErrMissingHeader) {
			t.Fatalf("seenErr = %v, want ErrMissingHeader", seenErr)
		}

		restored := webhookverify.Middleware(
			testSecret,
			webhookverify.WithNow(testNow),
			webhookverify.WithErrorHandler(func(w http.ResponseWriter, _ *http.Request, _ error) {
				w.WriteHeader(http.StatusForbidden)
			}),
			webhookverify.WithErrorHandler(nil),
		)(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusOK)
		}))

		rec2 := httptest.NewRecorder()
		restored.ServeHTTP(rec2, httptest.NewRequest(http.MethodPost, "/webhooks/stellar-tags", bytes.NewReader(testBody)))
		if rec2.Code != http.StatusUnauthorized {
			t.Fatalf("status after WithErrorHandler(nil) = %d, want 401", rec2.Code)
		}
	})
}

func TestContextHelpersAbsentAndNil(t *testing.T) {
	var nilCtx context.Context

	if p, ok := webhookverify.PayloadFromContext(nilCtx); ok || p != nil {
		t.Errorf("PayloadFromContext(nil) = (%v, %v), want (nil, false)", p, ok)
	}
	if p, ok := webhookverify.PayloadFromContext(context.Background()); ok || p != nil {
		t.Errorf("PayloadFromContext(Background) = (%v, %v), want (nil, false)", p, ok)
	}
	if b, ok := webhookverify.RawBodyFromContext(nilCtx); ok || b != nil {
		t.Errorf("RawBodyFromContext(nil) = (%v, %v), want (nil, false)", b, ok)
	}
	if b, ok := webhookverify.RawBodyFromContext(context.Background()); ok || b != nil {
		t.Errorf("RawBodyFromContext(Background) = (%v, %v), want (nil, false)", b, ok)
	}
}

func TestMiddlewareConcurrentRequests(t *testing.T) {
	handler := webhookverify.Middleware(
		testSecret,
		webhookverify.WithNow(testNow),
	)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		payload, ok := webhookverify.PayloadFromContext(r.Context())
		if !ok || (*payload)["id"] != "evt_123" {
			http.Error(w, "missing payload", http.StatusInternalServerError)
			return
		}
		raw, ok := webhookverify.RawBodyFromContext(r.Context())
		if !ok || !bytes.Equal(raw, testBody) {
			http.Error(w, "bad raw body", http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))

	const workers = 32
	var wg sync.WaitGroup
	errs := make(chan string, workers)

	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			req := httptest.NewRequest(http.MethodPost, "/webhooks/stellar-tags", bytes.NewReader(testBody))
			if idx%2 == 0 {
				req.Header.Set(webhookverify.HeaderTimestamp, testTimestamp)
				req.Header.Set(webhookverify.HeaderSignature, testKnownBoundSignature)
			}
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)

			want := http.StatusUnauthorized
			if idx%2 == 0 {
				want = http.StatusOK
			}
			if rec.Code != want {
				errs <- "unexpected status code"
			}
		}(i)
	}

	wg.Wait()
	close(errs)
	for msg := range errs {
		t.Error(msg)
	}
}
