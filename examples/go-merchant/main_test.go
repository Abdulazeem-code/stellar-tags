package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func testServer(t *testing.T) (*server, func()) {
	t.Helper()
	db, err := openDB(t.TempDir() + "/test.db")
	if err != nil {
		t.Fatal(err)
	}
	s := &server{
		db: db, secret: "test-secret",
		destination: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
		defaultAmount: "10", now: func() time.Time {
			return time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
		},
	}
	return s, func() { db.Close() }
}

func signedHeaders(secret string, body []byte, timestamp time.Time) http.Header {
	header := make(http.Header)
	value := timestamp.UTC().Format(time.RFC3339)
	header.Set("Stellar-Timestamp", value)
	header.Set("Stellar-Signature", sign(secret, append([]byte(value+"."), body...)))
	return header
}

func createTestInvoice(t *testing.T, s *server) map[string]any {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/invoices", bytes.NewBufferString(`{"amount":"10"}`))
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create status=%d body=%s", rec.Code, rec.Body)
	}
	var result map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	return result
}

func webhookRequest(t *testing.T, s *server, body []byte) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/webhooks/stellar-tags", bytes.NewReader(body))
	for key, values := range signedHeaders(s.secret, body, s.now()) {
		for _, value := range values {
			req.Header.Add(key, value)
		}
	}
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	return rec
}

func TestVerificationMatchingAndIdempotency(t *testing.T) {
	s, cleanup := testServer(t)
	defer cleanup()
	inv := createTestInvoice(t, s)
	memo := inv["memo"].(string)

	exact := []byte(`{"memo":"` + memo + `","amount":"10"}`)
	rec := webhookRequest(t, s, exact)
	if rec.Code != http.StatusOK {
		t.Fatalf("exact status=%d body=%s", rec.Code, rec.Body)
	}
	rec = webhookRequest(t, s, exact)
	if rec.Code != http.StatusOK {
		t.Fatalf("second status=%d body=%s", rec.Code, rec.Body)
	}

	underpaid := []byte(`{"memo":"` + memo + `","amount":"9"}`)
	rec = webhookRequest(t, s, underpaid)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("underpaid status=%d", rec.Code)
	}

	wrong := []byte(`{"memo":"wrong","amount":"10"}`)
	rec = webhookRequest(t, s, wrong)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("wrong memo status=%d", rec.Code)
	}
}

func TestVerificationFreshness(t *testing.T) {
	s, cleanup := testServer(t)
	defer cleanup()
	body := []byte(`{"memo":"none","amount":"10"}`)
	for _, timestamp := range []time.Time{s.now().Add(-6 * time.Minute), s.now().Add(2 * time.Minute)} {
		req := httptest.NewRequest(http.MethodPost, "/webhooks/stellar-tags", bytes.NewReader(body))
		for key, values := range signedHeaders(s.secret, body, timestamp) {
			for _, value := range values {
				req.Header.Add(key, value)
			}
		}
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("timestamp %s status=%d", timestamp, rec.Code)
		}
	}
}
