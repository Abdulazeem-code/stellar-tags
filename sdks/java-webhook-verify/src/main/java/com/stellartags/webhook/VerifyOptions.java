package com.stellartags.webhook;

import java.time.Instant;

/**
 * Tuning options for {@link WebhookVerifier#verify}.
 *
 * <p>All fields are optional — the defaults are safe for production use.
 */
public final class VerifyOptions {

    /**
     * When set, {@link WebhookVerifier} uses this instant instead of
     * {@link Instant#now()} for the freshness check. Useful for testing.
     */
    private Instant now;

    /**
     * When {@code true}, the verifier falls back to the legacy
     * {@code X-Webhook-Signature} (body-only HMAC) scheme if
     * {@code Stellar-Signature} is absent. Defaults to {@code false}.
     */
    private boolean acceptLegacy;

    public Instant getNow() {
        return now;
    }

    public VerifyOptions setNow(Instant now) {
        this.now = now;
        return this;
    }

    public boolean isAcceptLegacy() {
        return acceptLegacy;
    }

    public VerifyOptions setAcceptLegacy(boolean acceptLegacy) {
        this.acceptLegacy = acceptLegacy;
        return this;
    }
}
