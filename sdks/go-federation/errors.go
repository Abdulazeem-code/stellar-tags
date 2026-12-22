package federation

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
)

// Sentinel errors returned by the federation client.
var (
	// ErrNotFound is matched via errors.Is when the server answers HTTP 404 or
	// returns the NOT_FOUND error code.
	ErrNotFound = errors.New("federation: not found")
	// ErrInvalidParams is returned when required input is empty or malformed.
	ErrInvalidParams = errors.New("federation: invalid parameters")
	// ErrInvalidResponse is returned when a response is missing required fields
	// or cannot be decoded.
	ErrInvalidResponse = errors.New("federation: invalid response")
	// ErrMissingFederationServer is returned when stellar.toml has no
	// FEDERATION_SERVER entry.
	ErrMissingFederationServer = errors.New("federation: stellar.toml is missing FEDERATION_SERVER")
)

// FieldError describes a field-level validation failure returned by the API.
type FieldError struct {
	Field   string `json:"field"`
	Message string `json:"message"`
}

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
		return fmt.Sprintf("federation: api error %d (%s): %s", e.StatusCode, e.Code, e.Message)
	}
	if e.Message != "" {
		return fmt.Sprintf("federation: api error %d: %s", e.StatusCode, e.Message)
	}
	return fmt.Sprintf("federation: api error %d", e.StatusCode)
}

// Is lets errors.Is match a 404 response against ErrNotFound.
func (e *APIError) Is(target error) bool {
	if target != ErrNotFound {
		return false
	}
	return e.StatusCode == http.StatusNotFound || e.Code == "NOT_FOUND"
}

type apiErrorEnvelope struct {
	Success bool `json:"success"`
	Error   *struct {
		Code    string          `json:"code"`
		Message string          `json:"message"`
		Details json.RawMessage `json:"details,omitempty"`
	} `json:"error,omitempty"`
	Errors        []FieldError `json:"errors,omitempty"`
	CorrelationID string       `json:"correlation_id,omitempty"`
	ReferenceID   string       `json:"reference_id,omitempty"`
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
			apiErr.Details = env.Errors
			apiErr.Message = env.Errors[0].Message
			if statusCode == http.StatusUnprocessableEntity {
				apiErr.Code = "VALIDATION_FAILED"
			} else if statusCode == http.StatusBadRequest {
				apiErr.Code = "INVALID_INPUT"
			}
		}
	}

	if apiErr.Message == "" {
		apiErr.Message = http.StatusText(statusCode)
	}
	if apiErr.Message == "" {
		apiErr.Message = "unexpected HTTP status"
	}
	return apiErr
}
