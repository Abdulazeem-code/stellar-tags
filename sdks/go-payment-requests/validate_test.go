package paymentrequests

import (
	"errors"
	"strings"
	"testing"
)

func TestValidateAmount(t *testing.T) {
	valid := []string{
		"1",
		"25",
		"0.1",
		"0.0000001",
		"123456789.1234567",
		"00.50",
		"10.0000000",
	}
	for _, amt := range valid {
		if err := ValidateAmount(amt); err != nil {
			t.Errorf("ValidateAmount(%q) unexpected error: %v", amt, err)
		}
	}

	invalid := []string{
		"",
		"0",
		"0.0",
		"0.0000000",
		"000",
		"-1",
		"-0.5",
		"+1",
		".5",
		"5.",
		"1.12345678",
		"0.00000001",
		"1e5",
		"1,000",
		" 5",
		"5 ",
		"1.2.3",
		"abc",
	}
	for _, amt := range invalid {
		err := ValidateAmount(amt)
		if err == nil {
			t.Errorf("ValidateAmount(%q) expected error, got nil", amt)
			continue
		}
		if !errors.Is(err, ErrInvalidAmount) {
			t.Errorf("ValidateAmount(%q) error %v does not wrap ErrInvalidAmount", amt, err)
		}
	}
}

func TestValidateCreateParams(t *testing.T) {
	if err := ValidateCreateParams(CreateParams{Tag: "", Amount: "5"}); !errors.Is(err, ErrInvalidParams) {
		t.Fatalf("expected ErrInvalidParams for empty tag, got %v", err)
	}
	if err := ValidateCreateParams(CreateParams{Tag: "alice*stellartags.xyz", Amount: "1.12345678"}); !errors.Is(err, ErrInvalidAmount) {
		t.Fatalf("expected ErrInvalidAmount for 8 decimals, got %v", err)
	}
	if err := ValidateCreateParams(CreateParams{Tag: "alice*stellartags.xyz", Amount: "5", MemoType: "return"}); !errors.Is(err, ErrInvalidParams) {
		t.Fatalf("expected ErrInvalidParams for bad memoType, got %v", err)
	}
	if err := ValidateCreateParams(CreateParams{Tag: "alice*stellartags.xyz", Amount: "5", Description: strings.Repeat("a", 141)}); !errors.Is(err, ErrInvalidParams) {
		t.Fatalf("expected ErrInvalidParams for long description, got %v", err)
	}
	if err := ValidateCreateParams(CreateParams{Tag: "alice*stellartags.xyz", Amount: "5", IdempotencyKey: strings.Repeat("k", 129)}); !errors.Is(err, ErrInvalidParams) {
		t.Fatalf("expected ErrInvalidParams for long idempotency key, got %v", err)
	}
	if err := ValidateCreateParams(CreateParams{
		Tag:            "alice*stellartags.xyz",
		Amount:         "25.50",
		Asset:          "XLM",
		Memo:           "inv-42",
		MemoType:       MemoTypeText,
		Description:    "Order #42",
		IdempotencyKey: "key-1",
	}); err != nil {
		t.Fatalf("expected valid params, got %v", err)
	}
}
