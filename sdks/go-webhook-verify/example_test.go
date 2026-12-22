package webhookverify_test

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"time"

	webhookverify "github.com/Abdulazeem-code/stellar-tags/sdks/go-webhook-verify"
)

func ExampleVerify() {
	secret := "local-test-secret"
	rawBody := []byte(`{"event":"payment.received","id":"evt_123"}`)
	headers := http.Header{
		webhookverify.HeaderTimestamp: {"2026-11-21T10:00:00.000Z"},
		webhookverify.HeaderSignature: {"473e5e5c2f79eff477ff7d728a063c745362738b67d88720b0eb085d62fb1268"},
	}

	now := time.Date(2026, 11, 21, 10, 0, 0, 0, time.UTC)
	payload, err := webhookverify.Verify(rawBody, headers, secret, webhookverify.WithNow(now))
	if err != nil {
		fmt.Println("error:", err)
		return
	}

	fmt.Println((*payload)["event"], (*payload)["id"])
	// Output:
	// payment.received evt_123
}

func ExampleMiddleware() {
	secret := "local-test-secret"
	now := time.Date(2026, 11, 21, 10, 0, 0, 0, time.UTC)

	handler := webhookverify.Middleware(
		secret,
		webhookverify.WithNow(now),
	)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		payload, ok := webhookverify.PayloadFromContext(r.Context())
		if !ok {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		fmt.Println((*payload)["event"])
		w.WriteHeader(http.StatusOK)
	}))

	req := httptest.NewRequest(http.MethodPost, "/webhooks/stellar-tags", bytes.NewReader([]byte(`{"event":"payment.received","id":"evt_123"}`)))
	req.Header.Set(webhookverify.HeaderTimestamp, "2026-11-21T10:00:00.000Z")
	req.Header.Set(webhookverify.HeaderSignature, "473e5e5c2f79eff477ff7d728a063c745362738b67d88720b0eb085d62fb1268")

	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	fmt.Println(rec.Code)
	// Output:
	// payment.received
	// 200
}
