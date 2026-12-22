package webhookverify

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
)

type payloadContextKey struct{}
type rawBodyContextKey struct{}

type errorResponse struct {
	Valid  bool   `json:"valid"`
	Reason Reason `json:"reason,omitempty"`
	Error  string `json:"error,omitempty"`
}

func writeJSONError(w http.ResponseWriter, status int, body errorResponse) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func defaultErrorHandler(w http.ResponseWriter, _ *http.Request, err error) {
	var maxBytesErr *http.MaxBytesError
	if errors.As(err, &maxBytesErr) {
		writeJSONError(w, http.StatusRequestEntityTooLarge, errorResponse{
			Valid:  false,
			Reason: ReasonInvalidPayload,
		})
		return
	}

	var verr *VerificationError
	if errors.As(err, &verr) {
		writeJSONError(w, http.StatusUnauthorized, errorResponse{
			Valid:  false,
			Reason: verr.Reason,
		})
		return
	}

	if errors.Is(err, ErrEmptySecret) ||
		errors.Is(err, ErrInvalidTolerance) ||
		errors.Is(err, ErrInvalidMaxBodyBytes) {
		writeJSONError(w, http.StatusInternalServerError, errorResponse{
			Valid: false,
			Error: "INTERNAL_ERROR",
		})
		return
	}

	writeJSONError(w, http.StatusBadRequest, errorResponse{
		Valid:  false,
		Reason: ReasonInvalidPayload,
	})
}

func validateMiddlewareConfig(secret string, cfg config) error {
	if err := validateVerifyConfig(secret, cfg); err != nil {
		return err
	}
	if cfg.maxBodyBytes <= 0 {
		return ErrInvalidMaxBodyBytes
	}
	return nil
}

// Middleware returns a net/http middleware that verifies Stellar Tags webhook
// requests before calling next.
//
// On success, Middleware restores r.Body with the verified raw bytes, attaches
// the parsed *Payload and raw body bytes to the request context (retrievable
// via PayloadFromContext and RawBodyFromContext), and invokes next.
//
// On verification failure, the default error handler responds with HTTP 401
// Unauthorized and a JSON body {"valid":false,"reason":"..."}. Requests whose
// bodies exceed the configured limit (DefaultMaxBodyBytes by default) are
// rejected with HTTP 413 Request Entity Too Large. Invalid middleware
// configuration (empty secret, negative tolerance, or non-positive max body
// bytes) fails closed with HTTP 500 Internal Server Error on every request.
func Middleware(secret string, opts ...Option) func(http.Handler) http.Handler {
	cfg := applyOptions(opts)
	cfgErr := validateMiddlewareConfig(secret, cfg)

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if cfgErr != nil {
				writeJSONError(w, http.StatusInternalServerError, errorResponse{
					Valid: false,
					Error: "INTERNAL_ERROR",
				})
				return
			}

			var rawBody []byte
			if r.Body != nil {
				origBody := r.Body
				limited := http.MaxBytesReader(w, origBody, cfg.maxBodyBytes)
				var readErr error
				rawBody, readErr = io.ReadAll(limited)
				_ = origBody.Close()
				if readErr != nil {
					cfg.errorHandler(w, r, readErr)
					return
				}
			}

			r.Body = io.NopCloser(bytes.NewReader(rawBody))

			payload, err := verifyWithConfig(rawBody, r.Header, secret, cfg)
			if err != nil {
				cfg.errorHandler(w, r, err)
				return
			}

			ctx := context.WithValue(r.Context(), payloadContextKey{}, payload)
			ctx = context.WithValue(ctx, rawBodyContextKey{}, rawBody)
			if next != nil {
				next.ServeHTTP(w, r.WithContext(ctx))
			}
		})
	}
}

// PayloadFromContext retrieves the verified webhook *Payload stored in ctx by Middleware.
func PayloadFromContext(ctx context.Context) (*Payload, bool) {
	if ctx == nil {
		return nil, false
	}
	payload, ok := ctx.Value(payloadContextKey{}).(*Payload)
	if !ok || payload == nil {
		return nil, false
	}
	return payload, true
}

// RawBodyFromContext retrieves a defensive copy of the verified raw request body
// bytes stored in ctx by Middleware.
func RawBodyFromContext(ctx context.Context) ([]byte, bool) {
	if ctx == nil {
		return nil, false
	}
	raw, ok := ctx.Value(rawBodyContextKey{}).([]byte)
	if !ok {
		return nil, false
	}
	return bytes.Clone(raw), true
}
