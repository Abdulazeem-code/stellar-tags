use serde::{Deserialize, Serialize};

/// SEP-0002 federation lookup record returned by `GET /federation`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FederationRecord {
    pub stellar_address: String,
    pub account_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memo_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memo: Option<String>,
}

/// Primary tag lookup response returned by `GET /lookup?address=<G...>`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LookupResponse {
    pub username: String,
    pub address: String,
}

/// Subset of SEP-0001 `/.well-known/stellar.toml` used for federation discovery.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct StellarToml {
    #[serde(rename = "FEDERATION_SERVER")]
    pub federation_server: Option<String>,
}
