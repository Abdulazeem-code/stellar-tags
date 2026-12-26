package federation_test

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"

	"github.com/Abdulazeem-code/stellar-tags/sdks/go-federation"
)

func ExampleClient_ResolveTag() {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"stellar_address":"alice*stellartags.xyz","account_id":"GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7"}`))
	}))
	defer server.Close()

	client := federation.NewClient(federation.WithBaseURL(server.URL))
	record, err := client.ResolveTag(context.Background(), "alice*stellartags.xyz")
	if err != nil {
		fmt.Println("error:", err)
		return
	}
	fmt.Println(record.StellarAddress, "->", record.AccountID)
	// Output:
	// alice*stellartags.xyz -> GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7
}
