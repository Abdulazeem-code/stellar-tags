package paymentrequests

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
)

// Stable API error codes documented by the Stellar Tags server.
const (
	ErrCodeInvalidInput         = "INVALID_INPUT"
	ErrCodeUnauthenticated      = "UNAUTHENTICATED"
	ErrCodeForbidden            = "FORBIDDEN"
	ErrCodeNotFound             = "NOT_FOUND"
	ErrCodeMethodNotAllowed     = "METHOD_NOT_ALLOWED"
	ErrCodeConflict             = "CONFLICT"
	ErrCodePayloadTooLarge      = "PAYLOAD_TOO_LARGE"
	ErrCodeUnsupportedMediaType = "UNSUPPORTED_MEDIA_TYPE"
	ErrCodeValidationFailed     = "VALIDATION_FAILED"
	ErrCodeRateLimited          = "RATE_LIMITED"
	ErrCodeInternalError        = "INTERNAL_ERROR"
	ErrCodeUpstreamError        = "UPSTREAM_ERROR"
	ErrCodeServiceUnavailable   = "SERVICE_UNAVAILABLE"
)

// Sentinel errors returned by client-side validation and mapped API responses.
var (
	// ErrInvalidAmount is returned when an amount string is not a positive decimal
	// with at most 7 decimal places.
	ErrInvalidAmount = errors.New("paymentrequests: amount must be a positive decimal with at most 7 decimal places")
	// ErrInvalidParams is returned when required request parameters are missing or invalid.
	ErrInvalidParams = errors.New("paymentrequests: invalid parameters")
	// ErrMissingSigner is returned when a nil Signer is passed to a signed operation.
	ErrMissingSigner = errors.New("paymentrequests: signer is required")

	// API sentinel errors matched via errors.Is against *APIError.
	ErrInvalidInput     = errors.New("paymentrequests: invalid input")
	ErrUnauthenticated  = errors.New("paymentrequests: unauthenticated")
	ErrForbidden        = errors.New("paymentrequests: forbidden")
	ErrNotFound         = errors.New("paymentrequests: not found")
	ErrConflict         = errors.New("paymentrequests: conflict")
	ErrValidationFailed = errors.New("paymentrequests: validation failed")
	ErrRateLimited      = errors.New("paymentrequests: rate limited")
	ErrServerError      = errors.New("paymentrequests: server error")
)

// APIError represents a non-2xx HTTP error response from the Stellar Tags API.
type APIError struct {
	StatusCode    int
	Code          string
	Message       string
	Details       []FieldError
	CorrelationID string
	ReferenceID   string
	RawBody       []byte
}

// Error implements the error interface.
func (e *APIError) Error() string {
	if e.Code != "" && e.Message != "" {
		return fmt.Sprintf("paymentrequests: api error %d (%s): %s", e.StatusCode, e.Code, e.Message)
	}
	if e.Message != "" {
		return fmt.Sprintf("paymentrequests: api error %d: %s", e.StatusCode, e.Message)
	}
	return fmt.Sprintf("paymentrequests: api error %d", e.StatusCode)
}

// Is enables errors.Is matching against sentinel errors such as ErrNotFound,
// ErrUnauthenticated, ErrConflict, ErrValidationFailed, ErrRateLimited, etc.
func (e *APIError) Is(target error) bool {
	switch target {
	case ErrInvalidInput:
		return e.Code == ErrCodeInvalidInput || (e.Code == "" && e.StatusCode == http.StatusBadRequest)
	case ErrUnauthenticated:
		return e.Code == ErrCodeUnauthenticated || (e.Code == "" && e.StatusCode == http.StatusUnauthorized)
	case ErrForbidden:
		return e.Code == ErrCodeForbidden || (e.Code == "" && e.StatusCode == http.StatusForbidden)
	case ErrNotFound:
		return e.Code == ErrCodeNotFound || (e.Code == "" && e.StatusCode == http.StatusNotFound)
	case ErrConflict:
		return e.Code == ErrCodeConflict || (e.Code == "" && e.StatusCode == http.StatusConflict)
	case ErrValidationFailed:
		return e.Code == ErrCodeValidationFailed || (e.Code == "" && e.StatusCode == http.StatusUnprocessableEntity)
	case ErrRateLimited:
		return e.Code == ErrCodeRateLimited || (e.Code == "" && e.StatusCode == http.StatusTooManyRequests)
	case ErrServerError:
		return e.StatusCode >= 500 ||
			e.Code == ErrCodeInternalError ||
			e.Code == ErrCodeUpstreamError ||
			e.Code == ErrCodeServiceUnavailable
	default:
		return false
	}
}

func parseAPIError(statusCode int, body []byte) *APIError {
	apiErr := &APIError{
		StatusCode: statusCode,
		RawBody:    append([]byte(nil), body...),
	}

	var env apiErrorEnvelope
	if len(body) > 0 && json.Unmarshal(body, &env) == nil {
		apiErr.CorrelationID = env.CorrelationID
		apiErr.ReferenceID = env.ReferenceID

		if env.Error != nil {
			apiErr.Code = env.Error.Code
			apiErr.Message = env.Error.Message
			if len(env.Error.Details) > 0 {
				var details []FieldError
				if json.Unmarshal(env.Error.Details, &details) == nil {
					apiErr.Details = details
				}
			}
		} else if len(env.Errors) > 0 {
			// Handle schema-validation envelope: { "success": false, "errors": [...] }
			apiErr.Details = env.Errors
			if statusCode == http.StatusUnprocessableEntity {
				apiErr.Code = ErrCodeValidationFailed
			} else if statusCode == http.StatusBadRequest {
				apiErr.Code = ErrCodeInvalidInput
			}
			apiErr.Message = env.Errors[0].Message
		}
	}

	if apiErr.Message == "" {
		apiErr.Message = http.StatusText(statusCode)
	}
	return apiErr
}
