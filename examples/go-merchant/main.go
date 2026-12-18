package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

type server struct {
	db            *sql.DB
	secret        string
	destination   string
	defaultAmount string
	allowLegacy   bool
	now           func() time.Time
}

type invoice struct {
	ID        string `json:"id"`
	Memo      string `json:"memo"`
	Amount    string `json:"amount"`
	Status    string `json:"status"`
	CreatedAt string `json:"created_at"`
}

func env(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func openDB(path string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	if _, err := db.Exec(`CREATE TABLE IF NOT EXISTS invoices (
		id TEXT PRIMARY KEY,
		memo TEXT UNIQUE NOT NULL,
		amount TEXT NOT NULL,
		status TEXT NOT NULL DEFAULT 'pending',
		created_at TEXT NOT NULL
	)`); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

func sep7(destination, amount, memo, assetCode, assetIssuer string) string {
	params := url.Values{}
	params.Set("destination", destination)
	params.Set("amount", amount)
	params.Set("memo", memo)
	params.Set("memo_type", "MEMO_TEXT")
	if assetCode != "" && assetIssuer != "" {
		params.Set("asset_code", assetCode)
		params.Set("asset_issuer", assetIssuer)
	}
	return "web+stellar:pay?" + params.Encode()
}

func constantCompare(a, b string) bool {
	expected, err := hex.DecodeString(a)
	if err != nil {
		return false
	}
	actual, err := hex.DecodeString(b)
	if err != nil {
		return false
	}
	return hmac.Equal(expected, actual)
}

func verifyWebhook(body []byte, header http.Header, secret string, allowLegacy bool, now time.Time) (map[string]any, string) {
	timestamp := header.Get("Stellar-Timestamp")
	signature := header.Get("Stellar-Signature")
	if timestamp != "" || signature != "" {
		if timestamp == "" || signature == "" {
			return nil, "MISSING_HEADER"
		}
		parsed, err := time.Parse(time.RFC3339Nano, timestamp)
		if err != nil {
			return nil, "TIMESTAMP_EXPIRED"
		}
		age := now.Sub(parsed).Seconds()
		if age > 300 {
			return nil, "TIMESTAMP_EXPIRED"
		}
		if age < -60 {
			return nil, "TIMESTAMP_TOO_FAR_IN_FUTURE"
		}
		if !constantCompare(sign(secret, append([]byte(timestamp+"."), body...)), signature) {
			return nil, "INVALID_SIGNATURE"
		}
	} else {
		if !allowLegacy {
			return nil, "MISSING_HEADER"
		}
		legacy := header.Get("X-Webhook-Signature")
		if legacy == "" {
			return nil, "MISSING_HEADER"
		}
		if !constantCompare(sign(secret, body), legacy) {
			return nil, "INVALID_SIGNATURE"
		}
	}
	var payload map[string]any
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, "INVALID_PAYLOAD"
	}
	return payload, ""
}

func sign(secret string, message []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(message)
	return hex.EncodeToString(mac.Sum(nil))
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(value)
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch {
	case r.Method == http.MethodPost && r.URL.Path == "/invoices":
		s.createInvoice(w, r)
	case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/invoices/"):
		s.getInvoice(w, r)
	case r.Method == http.MethodPost && r.URL.Path == "/webhooks/stellar-tags":
		s.webhook(w, r)
	default:
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "not_found"})
	}
}

func (s *server) createInvoice(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Amount string `json:"amount"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&input)
	}
	amount := input.Amount
	if amount == "" {
		amount = s.defaultAmount
	}
	id := fmt.Sprintf("%d", s.now().UnixNano())
	memo := "invoice-" + strconv.FormatInt(s.now().UnixNano(), 36)
	_, err := s.db.Exec(
		"INSERT INTO invoices (id,memo,amount,status,created_at) VALUES (?,?,?,?,?)",
		id, memo, amount, "pending", s.now().UTC().Format(time.RFC3339),
	)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	payLink := sep7(s.destination, amount, memo, env("ASSET_CODE", ""), env("ASSET_ISSUER", ""))
	writeJSON(w, http.StatusCreated, map[string]any{
		"id": id, "memo": memo, "amount": amount, "status": "pending",
		"sep7_link": payLink, "pay_link": payLink,
	})
}

func (s *server) getInvoice(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/invoices/")
	path = strings.TrimPrefix(path, ":")
	var inv invoice
	err := s.db.QueryRow(
		"SELECT id,memo,amount,status,created_at FROM invoices WHERE id=?",
		path,
	).Scan(&inv.ID, &inv.Memo, &inv.Amount, &inv.Status, &inv.CreatedAt)
	if err == sql.ErrNoRows {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "not_found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, inv)
}

func (s *server) webhook(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(r.Body)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "INVALID_PAYLOAD"})
		return
	}
	payload, reason := verifyWebhook(body, r.Header, s.secret, s.allowLegacy, s.now())
	if reason != "" {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"error": reason})
		return
	}
	payment, _ := payload["payment"].(map[string]any)
	if payment == nil {
		payment = payload
	}
	memo, _ := payment["memo"].(string)
	amountValue := payment["amount"]
	amount := fmt.Sprint(amountValue)
	if memo == "" || amount == "" || amount == "<nil>" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "INVALID_PAYLOAD"})
		return
	}
	var inv invoice
	err = s.db.QueryRow(
		"SELECT id,memo,amount,status,created_at FROM invoices WHERE memo=?", memo,
	).Scan(&inv.ID, &inv.Memo, &inv.Amount, &inv.Status, &inv.CreatedAt)
	if err == sql.ErrNoRows {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "order_not_found"})
		return
	}
	paymentAmount, err1 := strconv.ParseFloat(amount, 64)
	expectedAmount, err2 := strconv.ParseFloat(inv.Amount, 64)
	if err1 != nil || err2 != nil || paymentAmount < expectedAmount {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{"error": "underpaid"})
		return
	}
	alreadyPaid := inv.Status == "paid"
	if !alreadyPaid {
		if _, err := s.db.Exec("UPDATE invoices SET status='paid' WHERE id=?", inv.ID); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"status": "paid", "id": inv.ID, "idempotent": alreadyPaid})
}

func main() {
	db, err := openDB(env("DATABASE", "invoices.db"))
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	s := &server{
		db: db, secret: env("WEBHOOK_SECRET", "replace-with-webhook-secret"),
		destination: env("DESTINATION", "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"),
		defaultAmount: env("AMOUNT", "10"),
		allowLegacy: strings.EqualFold(env("ALLOW_LEGACY_WEBHOOKS", "false"), "true"),
		now: time.Now,
	}
	log.Println("listening on", env("PORT", "8080"))
	log.Fatal(http.ListenAndServe(":"+env("PORT", "8080"), s))
}
