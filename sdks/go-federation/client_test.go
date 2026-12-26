package federation_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Abdulazeem-code/stellar-tags/sdks/go-federation"
)

const testAddress = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7"

func TestResolveTag(t *testing.T) {
	tests := []struct {
		name          string
		tag           string
		status        int
		body          string
		wantRecord    *federation.FederationRecord
		wantErr       bool
		wantNotFound  bool
		wantAPIError  bool
		wantCode      string
		wantErrString string
	}{
		{
			name:   "found",
			tag:    "alice*stellartags.xyz",
			status: http.StatusOK,
			body: `{"stellar_address":"alice*stellartags.xyz","account_id":"` + testAddress + `","memo_type":"text","memo":"hi"}`,
			wantRecord: &federation.FederationRecord{
				StellarAddress: "alice*stellartags.xyz",
				AccountID:      testAddress,
				MemoType:       "text",
				Memo:           "hi",
			},
		},
		{
			name:         "404 not found",
			tag:          "missing*stellartags.xyz",
			status:       http.StatusNotFound,
			body:         `{"success":false,"error":{"code":"NOT_FOUND","message":"Name not found"},"correlation_id":"corr-404"}`,
			wantErr:      true,
			wantNotFound: true,
			wantAPIError: true,
			wantCode:     "NOT_FOUND",
		},
		{
			name:         "500 server error",
			tag:          "alice*stellartags.xyz",
			status:       http.StatusInternalServerError,
			body:         `{"success":false,"error":{"code":"INTERNAL_ERROR","message":"Internal server error"},"reference_id":"ref-500"}`,
			wantErr:      true,
			wantAPIError: true,
			wantCode:     "INTERNAL_ERROR",
		},
		{
			name:          "missing account_id",
			tag:           "alice*stellartags.xyz",
			status:        http.StatusOK,
			body:          `{"stellar_address":"alice*stellartags.xyz"}`,
			wantErr:       true,
			wantErrString: "missing account_id",
		},
		{
			name:          "empty tag",
			tag:           "   ",
			wantErr:       true,
			wantErrString: "tag is required",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			called := false
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				called = true
				if r.Method != http.MethodGet {
					t.Errorf("method = %q, want GET", r.Method)
				}
				if r.URL.Path != "/federation" {
					t.Errorf("path = %q, want /federation", r.URL.Path)
				}
				if got := r.URL.Query().Get("q"); got != strings.TrimSpace(tc.tag) {
					t.Errorf("q = %q, want %q", got, strings.TrimSpace(tc.tag))
				}
				if got := r.URL.Query().Get("type"); got != "name" {
					t.Errorf("type = %q, want name", got)
				}
				if got := r.Header.Get("Accept"); got != "application/json" {
					t.Errorf("Accept = %q, want application/json", got)
				}
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer srv.Close()

			client := federation.NewClient(federation.WithBaseURL(srv.URL))
			record, err := client.ResolveTag(context.Background(), tc.tag)

			if tc.wantErrString != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantErrString) {
					t.Fatalf("error = %v, want substring %q", err, tc.wantErrString)
				}
				return
			}
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error, got nil")
				}
				if errors.Is(err, federation.ErrNotFound) != tc.wantNotFound {
					t.Errorf("errors.Is(err, ErrNotFound) = %v, want %v", errors.Is(err, federation.ErrNotFound), tc.wantNotFound)
				}
				var apiErr *federation.APIError
				if errors.As(err, &apiErr) != tc.wantAPIError {
					t.Fatalf("errors.As(*APIError) = %v, want %v (err=%v)", errors.As(err, &apiErr), tc.wantAPIError, err)
				}
				if tc.wantAPIError {
					if apiErr.StatusCode != tc.status {
						t.Errorf("StatusCode = %d, want %d", apiErr.StatusCode, tc.status)
					}
					if apiErr.Code != tc.wantCode {
						t.Errorf("Code = %q, want %q", apiErr.Code, tc.wantCode)
					}
					if apiErr.Message == "" {
						t.Errorf("Message is empty")
					}
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if record == nil || *record != *tc.wantRecord {
				t.Errorf("record = %+v, want %+v", record, tc.wantRecord)
			}
			if !called {
				t.Errorf("server was not called")
			}
		})
	}
}

func TestLookupAddress(t *testing.T) {
	tests := []struct {
		name         string
		address      string
		status       int
		body         string
		wantLookup   *federation.LookupResponse
		wantErr      bool
		wantNotFound bool
	}{
		{
			name:    "found",
			address: testAddress,
			status:  http.StatusOK,
			body:    `{"username":"alice*stellartags.xyz","address":"` + testAddress + `"}`,
			wantLookup: &federation.LookupResponse{
				Username: "alice*stellartags.xyz",
				Address:  testAddress,
			},
		},
		{
			name:         "404 not found",
			address:      testAddress,
			status:       http.StatusNotFound,
			body:         `{"success":false,"error":{"code":"NOT_FOUND","message":"Address not found"}}`,
			wantErr:      true,
			wantNotFound: true,
		},
		{
			name:    "5xx server error",
			address: testAddress,
			status:  http.StatusBadGateway,
			body:    `<html>Bad Gateway</html>`,
			wantErr: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/lookup" {
					t.Errorf("path = %q, want /lookup", r.URL.Path)
				}
				if got := r.URL.Query().Get("address"); got != tc.address {
					t.Errorf("address = %q, want %q", got, tc.address)
				}
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer srv.Close()

			client := federation.NewClient(federation.WithBaseURL(srv.URL + "/"))
			lookup, err := client.LookupAddress(context.Background(), tc.address)

			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error, got nil")
				}
				if errors.Is(err, federation.ErrNotFound) != tc.wantNotFound {
					t.Errorf("errors.Is(err, ErrNotFound) = %v, want %v", errors.Is(err, federation.ErrNotFound), tc.wantNotFound)
				}
				var apiErr *federation.APIError
				if !errors.As(err, &apiErr) {
					t.Fatalf("expected *APIError, got %T: %v", err, err)
				}
				if apiErr.StatusCode != tc.status {
					t.Errorf("StatusCode = %d, want %d", apiErr.StatusCode, tc.status)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if lookup == nil || *lookup != *tc.wantLookup {
				t.Errorf("lookup = %+v, want %+v", lookup, tc.wantLookup)
			}
		})
	}
}

func TestDiscoverFederationServer(t *testing.T) {
	tests := []struct {
		name       string
		status     int
		body       string
		wantServer string
		wantErr    error
	}{
		{
			name:       "discovers top-level FEDERATION_SERVER",
			status:     http.StatusOK,
			body:       "# comment\nFEDERATION_SERVER = 'https://stellar-tags.onrender.com/federation/'\n[SECTION]\nFEDERATION_SERVER=\"https://ignored.example.com/federation\"\n",
			wantServer: "https://stellar-tags.onrender.com/federation",
		},
		{
			name:    "missing FEDERATION_SERVER",
			status:  http.StatusOK,
			body:    "[SECTION]\nFEDERATION_SERVER=\"https://wrong.example.com/federation\"\n",
			wantErr: federation.ErrMissingFederationServer,
		},
		{
			name:    "http error",
			status:  http.StatusNotFound,
			body:    `{"success":false,"error":{"code":"NOT_FOUND","message":"Not found"}}`,
			wantErr: federation.ErrNotFound,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/.well-known/stellar.toml" {
					t.Errorf("path = %q, want /.well-known/stellar.toml", r.URL.Path)
				}
				if got := r.Header.Get("Accept"); !strings.Contains(got, "text/plain") {
					t.Errorf("Accept = %q, want text/plain", got)
				}
				w.Header().Set("Content-Type", "text/plain")
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer srv.Close()

			discovered, err := federation.DiscoverFederationServer(context.Background(), srv.URL)
			if tc.wantErr != nil {
				if !errors.Is(err, tc.wantErr) {
					t.Fatalf("error = %v, want errors.Is(_, %v)", err, tc.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if discovered != tc.wantServer {
				t.Errorf("server = %q, want %q", discovered, tc.wantServer)
			}
		})
	}
}

func TestClient_Timeout(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-time.After(2 * time.Second):
		}
	}))
	defer srv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Millisecond)
	defer cancel()

	client := federation.NewClient(federation.WithBaseURL(srv.URL))
	_, err := client.ResolveTag(ctx, "alice*stellartags.xyz")
	if err == nil {
		t.Fatal("expected timeout error, got nil")
	}
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("error = %v, want context.DeadlineExceeded", err)
	}
}

func TestClient_CustomHTTPClientAndBaseURL(t *testing.T) {
	calls := 0
	transport := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.String() != "https://example.test/api/v1/federation?q=alice%2Astellartags.xyz&type=name" {
			t.Errorf("URL = %q", r.URL.String())
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": []string{"application/json"}},
			Body:       ioNopCloser(`{"stellar_address":"alice*stellartags.xyz","account_id":"` + testAddress + `"}`),
			Request:    r,
		}, nil
	})
	client := federation.NewClient(
		federation.WithBaseURL("https://example.test/api/v1/"),
		federation.WithHTTPClient(&http.Client{Transport: transport, Timeout: time.Second}),
	)

	record, err := client.ResolveTag(context.Background(), "alice*stellartags.xyz")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if calls != 1 || record.AccountID != testAddress {
		t.Errorf("calls = %d, record = %+v", calls, record)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func ioNopCloser(body string) *nopCloser {
	return &nopCloser{Reader: strings.NewReader(body)}
}

type nopCloser struct {
	*strings.Reader
}

func (n *nopCloser) Close() error { return nil }
