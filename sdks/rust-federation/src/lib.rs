//! Async Rust client for the Stellar Tags federation, lookup, and SEP-0001
//! discovery endpoints.
//!
//! # Quick Start
//!
//! ```no_run
//! use stellar_tags_federation::{FederationClient, DEFAULT_BASE_URL};
//!
//! # async fn run() -> Result<(), stellar_tags_federation::Error> {
//! let client = FederationClient::new(DEFAULT_BASE_URL)?;
//! let record = client.resolve_tag("alice*stellartags.xyz").await?;
//! println!("{} -> {}", record.stellar_address, record.account_id);
//! # Ok(())
//! # }
//! ```

mod error;
mod types;

pub use error::{Error, FieldError};
pub use types::{FederationRecord, LookupResponse};

use std::time::Duration;

use reqwest::header::ACCEPT;
use url::Url;

use crate::types::StellarToml;

/// Public Stellar Tags testnet API base URL.
pub const DEFAULT_BASE_URL: &str = "https://stellar-tags.onrender.com";

const DEFAULT_TIMEOUT: Duration = Duration::from_secs(15);

/// Async client for Stellar Tags federation (`SEP-0002`), address lookup,
/// and `stellar.toml` (`SEP-0001`) discovery.
#[derive(Debug, Clone)]
pub struct FederationClient {
    base_url: Url,
    http: reqwest::Client,
}

impl FederationClient {
    /// Creates a new client targeting `base_url` (for example [`DEFAULT_BASE_URL`]).
    pub fn new(base_url: impl AsRef<str>) -> Result<Self, Error> {
        let http = reqwest::Client::builder()
            .timeout(DEFAULT_TIMEOUT)
            .build()?;
        Self::with_http_client(base_url, http)
    }

    /// Creates a new client with a caller-provided [`reqwest::Client`].
    pub fn with_http_client(
        base_url: impl AsRef<str>,
        http: reqwest::Client,
    ) -> Result<Self, Error> {
        let trimmed = base_url.as_ref().trim().trim_end_matches('/');
        if trimmed.is_empty() {
            return Err(Error::InvalidInput("base_url cannot be empty".to_string()));
        }
        let parsed = Url::parse(trimmed)?;
        Ok(Self {
            base_url: parsed,
            http,
        })
    }

    /// Returns the configured base URL.
    pub fn base_url(&self) -> &Url {
        &self.base_url
    }

    /// Resolves a Stellar Tag (`name*domain`) via `GET /federation?q=<tag>&type=name`.
    pub async fn resolve_tag(&self, tag: &str) -> Result<FederationRecord, Error> {
        let tag = tag.trim();
        if tag.is_empty() {
            return Err(Error::InvalidInput("tag cannot be empty".to_string()));
        }

        let mut endpoint = self.endpoint("/federation")?;
        endpoint
            .query_pairs_mut()
            .append_pair("q", tag)
            .append_pair("type", "name");

        self.get_json(endpoint, tag).await
    }

    /// Reverse-resolves a Stellar account ID (`G...`) via `GET /federation?q=<id>&type=id`.
    pub async fn resolve_account_id(&self, account_id: &str) -> Result<FederationRecord, Error> {
        let account_id = account_id.trim();
        if account_id.is_empty() {
            return Err(Error::InvalidInput(
                "account_id cannot be empty".to_string(),
            ));
        }

        let mut endpoint = self.endpoint("/federation")?;
        endpoint
            .query_pairs_mut()
            .append_pair("q", account_id)
            .append_pair("type", "id");

        self.get_json(endpoint, account_id).await
    }

    /// Looks up the primary Stellar Tag for an address via `GET /lookup?address=<G...>`.
    pub async fn lookup_address(&self, address: &str) -> Result<LookupResponse, Error> {
        let address = address.trim();
        if address.is_empty() {
            return Err(Error::InvalidInput("address cannot be empty".to_string()));
        }

        let mut endpoint = self.endpoint("/lookup")?;
        endpoint.query_pairs_mut().append_pair("address", address);

        self.get_json(endpoint, address).await
    }

    /// Fetches `/.well-known/stellar.toml` from `domain_or_base_url` and returns
    /// the published `FEDERATION_SERVER` URL.
    ///
    /// Accepts either a bare domain (e.g. `"stellar-tags.onrender.com"`, which
    /// defaults to `https://`) or an explicit origin/URL (e.g. `"http://127.0.0.1:8080"`).
    pub async fn discover_federation_server(
        &self,
        domain_or_base_url: &str,
    ) -> Result<String, Error> {
        let raw = domain_or_base_url.trim().trim_end_matches('/');
        if raw.is_empty() {
            return Err(Error::InvalidInput("domain cannot be empty".to_string()));
        }

        let origin = if raw.starts_with("http://") || raw.starts_with("https://") {
            raw.to_string()
        } else {
            format!("https://{raw}")
        };

        let endpoint = Url::parse(&format!("{origin}/.well-known/stellar.toml"))?;
        let resp = self
            .http
            .get(endpoint.clone())
            .header(ACCEPT, "text/plain, application/toml, */*")
            .send()
            .await?;

        let status = resp.status();
        let body = resp.text().await?;
        if !status.is_success() {
            return Err(Error::from_http_response(status, raw, &body));
        }

        let parsed: StellarToml = toml::from_str(&body)?;
        let server = parsed
            .federation_server
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .ok_or(Error::MissingFederationServer)?;

        // Validate that FEDERATION_SERVER is a well-formed URL.
        Url::parse(&server)?;
        Ok(server)
    }

    fn endpoint(&self, path: &str) -> Result<Url, Error> {
        let base = self.base_url.as_str().trim_end_matches('/');
        Ok(Url::parse(&format!("{base}{path}"))?)
    }

    async fn get_json<T: serde::de::DeserializeOwned>(
        &self,
        url: Url,
        resource: &str,
    ) -> Result<T, Error> {
        let resp = self
            .http
            .get(url)
            .header(ACCEPT, "application/json")
            .send()
            .await?;

        let status = resp.status();
        let body = resp.text().await?;
        if !status.is_success() {
            return Err(Error::from_http_response(status, resource, &body));
        }

        Ok(serde_json::from_str(&body)?)
    }
}

/// Convenience function that resolves `tag` against [`DEFAULT_BASE_URL`].
pub async fn resolve_tag(tag: &str) -> Result<FederationRecord, Error> {
    FederationClient::new(DEFAULT_BASE_URL)?
        .resolve_tag(tag)
        .await
}

/// Convenience function that looks up `address` against [`DEFAULT_BASE_URL`].
pub async fn lookup_address(address: &str) -> Result<LookupResponse, Error> {
    FederationClient::new(DEFAULT_BASE_URL)?
        .lookup_address(address)
        .await
}

/// Convenience function that discovers `FEDERATION_SERVER` from `/.well-known/stellar.toml`
/// on `domain_or_base_url`.
pub async fn discover_federation_server(domain_or_base_url: &str) -> Result<String, Error> {
    FederationClient::new(DEFAULT_BASE_URL)?
        .discover_federation_server(domain_or_base_url)
        .await
}
