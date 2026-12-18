use serde::Deserialize;
use thiserror::Error;

/// Field-level validation error returned inside a Stellar Tags API error envelope.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct FieldError {
    pub field: String,
    pub message: String,
}

#[derive(Debug, Deserialize)]
struct ApiErrorEnvelope {
    error: Option<ApiErrorBody>,
    errors: Option<Vec<FieldError>>,
    correlation_id: Option<String>,
    reference_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ApiErrorBody {
    code: Option<String>,
    message: Option<String>,
    details: Option<Vec<FieldError>>,
}

/// Errors returned by the Stellar Tags federation client.
#[derive(Debug, Error)]
pub enum Error {
    /// The requested tag, address, or `stellar.toml` resource was not found (HTTP 404).
    #[error("not found ({resource}): {message}")]
    NotFound { resource: String, message: String },

    /// The server returned a non-2xx HTTP error (other than 404).
    #[error("api error {status} ({code:?}): {message}")]
    Api {
        status: u16,
        code: Option<String>,
        message: String,
        details: Vec<FieldError>,
        correlation_id: Option<String>,
        reference_id: Option<String>,
    },

    /// Caller supplied an empty or malformed input before a network call was made.
    #[error("invalid input: {0}")]
    InvalidInput(String),

    /// `/.well-known/stellar.toml` was valid TOML but did not declare a non-empty `FEDERATION_SERVER`.
    #[error("stellar.toml is missing FEDERATION_SERVER")]
    MissingFederationServer,

    /// Failed to parse `/.well-known/stellar.toml`.
    #[error("invalid stellar.toml: {0}")]
    InvalidToml(#[from] toml::de::Error),

    /// Failed to deserialize a JSON response body.
    #[error("invalid json response: {0}")]
    InvalidJson(#[from] serde_json::Error),

    /// Transport or TLS error from `reqwest`.
    #[error("http error: {0}")]
    Http(#[from] reqwest::Error),

    /// Failed to build a request URL.
    #[error("invalid url: {0}")]
    Url(#[from] url::ParseError),
}

impl Error {
    /// Returns `true` if this error represents an HTTP 5xx server failure.
    pub fn is_server_error(&self) -> bool {
        matches!(self, Error::Api { status, .. } if *status >= 500)
    }

    /// Returns `true` if this error represents an HTTP 404 Not Found response.
    pub fn is_not_found(&self) -> bool {
        matches!(self, Error::NotFound { .. })
    }

    pub(crate) fn from_http_response(
        status: reqwest::StatusCode,
        resource: &str,
        body: &str,
    ) -> Self {
        let parsed = serde_json::from_str::<ApiErrorEnvelope>(body).ok();

        let (code, message, details, correlation_id, reference_id) = match parsed {
            Some(env) => {
                if let Some(err_body) = env.error {
                    (
                        err_body.code,
                        err_body
                            .message
                            .filter(|m| !m.is_empty())
                            .unwrap_or_else(|| status_fallback_message(status)),
                        err_body.details.unwrap_or_default(),
                        env.correlation_id,
                        env.reference_id,
                    )
                } else if let Some(errs) = env.errors {
                    let msg = errs
                        .first()
                        .map(|e| e.message.clone())
                        .unwrap_or_else(|| status_fallback_message(status));
                    (None, msg, errs, env.correlation_id, env.reference_id)
                } else {
                    (
                        None,
                        status_fallback_message(status),
                        Vec::new(),
                        env.correlation_id,
                        env.reference_id,
                    )
                }
            }
            None => (
                None,
                status_fallback_message(status),
                Vec::new(),
                None,
                None,
            ),
        };

        if status == reqwest::StatusCode::NOT_FOUND {
            return Error::NotFound {
                resource: resource.to_string(),
                message,
            };
        }

        Error::Api {
            status: status.as_u16(),
            code,
            message,
            details,
            correlation_id,
            reference_id,
        }
    }
}

fn status_fallback_message(status: reqwest::StatusCode) -> String {
    status
        .canonical_reason()
        .unwrap_or("unexpected HTTP status")
        .to_string()
}
