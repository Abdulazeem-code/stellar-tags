package com.stellartags.webhook;

/**
 * Thrown by {@link WebhookVerifier#verify} when a request fails any part of
 * the verification process.
 *
 * <p>Always inspect {@link #getError()} rather than parsing the message string,
 * which is intended for human-readable logs only.
 */
public final class WebhookVerificationException extends RuntimeException {

    private final VerificationError error;

    public WebhookVerificationException(VerificationError error, String message) {
        super(message);
        this.error = error;
    }

    /** The structured error code that caused this exception. */
    public VerificationError getError() {
        return error;
    }
}
