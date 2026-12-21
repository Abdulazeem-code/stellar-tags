package federation

// FederationRecord is a SEP-0002 federation lookup record returned by
// GET /federation.
type FederationRecord struct {
	StellarAddress string `json:"stellar_address"`
	AccountID      string `json:"account_id"`
	MemoType       string `json:"memo_type,omitempty"`
	Memo           string `json:"memo,omitempty"`
}

// LookupResponse is the primary tag lookup response returned by
// GET /lookup?address=<G...>.
type LookupResponse struct {
	Username string `json:"username"`
	Address  string `json:"address"`
}
