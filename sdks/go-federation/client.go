// Package federation provides a dependency-free Go client for the Stellar Tags
// federation (`SEP-0002`), reverse address lookup, and `stellar.toml`
// (`SEP-0001`) discovery endpoints.
package federation

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// DefaultBaseURL is the public Stellar Tags testnet API base URL.
const DefaultBaseURL = "https://stellar-tags.onrender.com"

const (
	defaultHTTPTimeout    = 15 * time.Second
	maxResponseBodyBytes  = 1 << 20 // 1 MiB safety bound for response bodies
	acceptTomlHeaderValue = "text/plain, application/toml, */*"
)

// Client communicates with the Stellar Tags federation API.
type Client struct {
	baseURL    string
	httpClient *http.Client
}

// Option configures a Client created with NewClient.
type Option func(*Client)

// WithBaseURL overrides the default API base URL. Trailing slashes are trimmed
// automatically.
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

// NewClient creates a new Stellar Tags federation client.
func NewClient(opts ...Option) *Client {
	c := &Client{
		baseURL: DefaultBaseURL,
		httpClient: &http.Client{
			Timeout: defaultHTTPTimeout,
		},
	}
	for _, opt := range opts {
		if opt != nil {
			opt(c)
		}
	}
	return c
}

// ResolveTag resolves a Stellar Tag ("name*domain") via
// GET /federation?q=<tag>&type=name.
func (c *Client) ResolveTag(ctx context.Context, tag string) (*FederationRecord, error) {
	tag = strings.TrimSpace(tag)
	if tag == "" {
		return nil, fmt.Errorf("%w: tag is required", ErrInvalidParams)
	}

	endpoint := c.baseURL + "/federation?q=" + url.QueryEscape(tag) + "&type=name"
	var record FederationRecord
	if err := c.getJSON(ctx, endpoint, tag, &record); err != nil {
		return nil, err
	}
	if record.AccountID == "" {
		return nil, fmt.Errorf("%w: federation response is missing account_id", ErrInvalidResponse)
	}
	return &record, nil
}

// LookupAddress looks up the primary Stellar Tag for an address via
// GET /lookup?address=<G...>.
func (c *Client) LookupAddress(ctx context.Context, address string) (*LookupResponse, error) {
	address = strings.TrimSpace(address)
	if address == "" {
		return nil, fmt.Errorf("%w: address is required", ErrInvalidParams)
	}

	endpoint := c.baseURL + "/lookup?address=" + url.QueryEscape(address)
	var lookup LookupResponse
	if err := c.getJSON(ctx, endpoint, address, &lookup); err != nil {
		return nil, err
	}
	if lookup.Username == "" {
		return nil, fmt.Errorf("%w: lookup response is missing username", ErrInvalidResponse)
	}
	return &lookup, nil
}

// DiscoverFederationServer fetches /.well-known/stellar.toml from domain and
// returns the published FEDERATION_SERVER URL.
//
// domain can be a bare host name (https:// is added) or an explicit origin such
// as "http://127.0.0.1:8080".
func (c *Client) DiscoverFederationServer(ctx context.Context, domain string) (string, error) {
	domain = strings.TrimSpace(domain)
	if domain == "" {
		return "", fmt.Errorf("%w: domain is required", ErrInvalidParams)
	}

	origin := domain
	if !strings.HasPrefix(origin, "http://") && !strings.HasPrefix(origin, "https://") {
		origin = "https://" + origin
	}
	origin = strings.TrimRight(origin, "/")

	tomlURL := origin + "/.well-known/stellar.toml"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, tomlURL, nil)
	if err != nil {
		return "", fmt.Errorf("federation: build stellar.toml request: %w", err)
	}
	req.Header.Set("Accept", acceptTomlHeaderValue)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("federation: fetch stellar.toml: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBodyBytes))
	if err != nil {
		return "", fmt.Errorf("federation: read stellar.toml response: %w", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", parseAPIError(resp.StatusCode, body)
	}

	server, err := parseFederationServer(string(body))
	if err != nil {
		return "", err
	}
	if err := validateHTTPURL(server); err != nil {
		return "", fmt.Errorf("%w: invalid FEDERATION_SERVER %q: %v", ErrInvalidResponse, server, err)
	}
	return strings.TrimRight(server, "/"), nil
}

// ResolveTag resolves a Stellar Tag against DefaultBaseURL.
func ResolveTag(ctx context.Context, tag string) (*FederationRecord, error) {
	return NewClient().ResolveTag(ctx, tag)
}

// LookupAddress looks up the primary Stellar Tag for an address against
// DefaultBaseURL.
func LookupAddress(ctx context.Context, address string) (*LookupResponse, error) {
	return NewClient().LookupAddress(ctx, address)
}

// DiscoverFederationServer discovers FEDERATION_SERVER from domain's
// /.well-known/stellar.toml using the default HTTP client.
func DiscoverFederationServer(ctx context.Context, domain string) (string, error) {
	return NewClient().DiscoverFederationServer(ctx, domain)
}

func (c *Client) getJSON(ctx context.Context, endpoint, resource string, dst any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return fmt.Errorf("federation: build request: %w", err)
	}
	req.Header.Set("Accept", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("federation: request for %s failed: %w", resource, err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBodyBytes))
	if err != nil {
		return fmt.Errorf("federation: read response for %s: %w", resource, err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return parseAPIError(resp.StatusCode, body)
	}
	if len(body) == 0 {
		return fmt.Errorf("%w: empty response for %s", ErrInvalidResponse, resource)
	}
	if err := json.Unmarshal(body, dst); err != nil {
		return fmt.Errorf("%w: decode %s response: %v", ErrInvalidResponse, resource, err)
	}
	return nil
}

func parseFederationServer(toml string) (string, error) {
	for _, rawLine := range strings.Split(toml, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		// Only scan top-level keys.
		if strings.HasPrefix(line, "[") {
			break
		}
		eq := strings.Index(line, "=")
		if eq < 0 || strings.TrimSpace(line[:eq]) != "FEDERATION_SERVER" {
			continue
		}
		value := strings.TrimSpace(line[eq+1:])
		switch {
		case strings.HasPrefix(value, `"`), strings.HasPrefix(value, `'`):
			quote := value[0]
			end := strings.IndexByte(value[1:], quote)
			if end < 0 {
				return "", fmt.Errorf("%w: malformed FEDERATION_SERVER", ErrInvalidResponse)
			}
			value = value[1 : 1+end]
		default:
			if i := strings.IndexAny(value, " \t#"); i >= 0 {
				value = value[:i]
			}
		}
		value = strings.TrimSpace(value)
		if value == "" {
			return "", ErrMissingFederationServer
		}
		return value, nil
	}
	return "", ErrMissingFederationServer
}

func validateHTTPURL(rawURL string) error {
	parsed, err := url.Parse(rawURL)
	if err != nil {
		return err
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return fmt.Errorf("unsupported scheme %q", parsed.Scheme)
	}
	if parsed.Host == "" {
		return fmt.Errorf("missing host")
	}
	return nil
}
