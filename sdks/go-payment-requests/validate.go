package paymentrequests

import (
	"fmt"
	"strings"
)

const (
	maxAmountDecimals   = 7
	maxIdempotencyChars = 128
	maxDescriptionChars = 140
)

// ValidateAmount checks that amount is a strictly positive decimal string with
// at most 7 fractional digits (Stellar stroop precision).
//
// Valid examples: "1", "25.5", "0.0000001", "1000.1234567".
// Invalid examples: "", "0", "0.0000000", "-5", "+5", ".5", "5.", "1.12345678", "1e2", " 5 ".
func ValidateAmount(amount string) error {
	if amount == "" {
		return fmt.Errorf("%w: empty amount", ErrInvalidAmount)
	}

	dotIdx := -1
	hasNonZero := false

	for i := 0; i < len(amount); i++ {
		c := amount[i]
		if c == '.' {
			if dotIdx != -1 {
				return fmt.Errorf("%w: multiple decimal points in %q", ErrInvalidAmount, amount)
			}
			dotIdx = i
			continue
		}
		if c < '0' || c > '9' {
			return fmt.Errorf("%w: invalid character %q in %q", ErrInvalidAmount, c, amount)
		}
		if c != '0' {
			hasNonZero = true
		}
	}

	if dotIdx == 0 {
		return fmt.Errorf("%w: missing integer part in %q", ErrInvalidAmount, amount)
	}
	if dotIdx != -1 {
		fracLen := len(amount) - dotIdx - 1
		if fracLen == 0 {
			return fmt.Errorf("%w: trailing decimal point in %q", ErrInvalidAmount, amount)
		}
		if fracLen > maxAmountDecimals {
			return fmt.Errorf("%w: %q has %d decimal places (max %d)", ErrInvalidAmount, amount, fracLen, maxAmountDecimals)
		}
	}
	if !hasNonZero {
		return fmt.Errorf("%w: amount %q must be greater than zero", ErrInvalidAmount, amount)
	}

	return nil
}

// ValidateCreateParams validates client-side constraints on CreateParams before
// sending a request to the server.
func ValidateCreateParams(params CreateParams) error {
	if strings.TrimSpace(params.Tag) == "" {
		return fmt.Errorf("%w: tag is required", ErrInvalidParams)
	}
	if err := ValidateAmount(params.Amount); err != nil {
		return err
	}
	if params.MemoType != "" {
		switch params.MemoType {
		case MemoTypeText, MemoTypeID, MemoTypeHash:
		default:
			return fmt.Errorf("%w: unsupported memoType %q", ErrInvalidParams, params.MemoType)
		}
	}
	if len(params.Description) > maxDescriptionChars {
		return fmt.Errorf("%w: description exceeds %d characters", ErrInvalidParams, maxDescriptionChars)
	}
	if len(params.IdempotencyKey) > maxIdempotencyChars {
		return fmt.Errorf("%w: idempotency key exceeds %d characters", ErrInvalidParams, maxIdempotencyChars)
	}
	return nil
}
