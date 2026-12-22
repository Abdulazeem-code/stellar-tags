package com.stellartags.webhook;

/**
 * Structured error codes returned inside {@link WebhookVerificationException}.
 */
public enum VerificationError {

    /** No recognisable signature header was present in the request. */
    MISSING_SIGNATURE,

    /** The timestamp header was absent or could not be parsed. */
    MISSING_TIMESTAMP,

    /** The timestamp could not be parsed as ISO-8601 UTC. */
    INVALID_TIMESTAMP,

    /**
     * The timestamp is older than 5 minutes — treat as a potential replay attack.
     */
    TIMESTAMP_EXPIRED,

    /**
     * The timestamp is more than 1 minute in the future — treat as clock skew
     * or a tampered request.
     */
    TIMESTAMP_TOO_FAR_IN_FUTURE,

    /** The computed HMAC does not match the value in the signature header. */
    INVALID_SIGNATURE,
}
