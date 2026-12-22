package com.stellartags.webhook;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.HexFormat;
import java.util.Map;

/**
 * Verifies incoming Stellar Tags webhook signatures.
 *
 * <p>The primary scheme ({@code Stellar-Signature}) binds the timestamp to the
 * signature: {@code HMAC-SHA256(key=secret, message=timestamp + "." + rawBody)}.
 * The legacy scheme ({@code X-Webhook-Signature}) uses the raw body only and
 * is accepted only when the caller opts in via
 * {@link VerifyOptions#setAcceptLegacy(boolean)}.
 *
 * <p>All comparisons use {@link MessageDigest#isEqual} for constant-time safety.
 */
public final class WebhookVerifier {

    /** Maximum age of a valid timestamp (5 minutes). */
    static final long MAX_AGE_SECONDS = 300L;
    /** Maximum clock skew into the future (1 minute). */
    static final long MAX_FUTURE_SECONDS = 60L;

    private static final String HMAC_ALGO = "HmacSHA256";

    private WebhookVerifier() {}

    // -------------------------------------------------------------------------
    // Public API
    // -------------------------------------------------------------------------

    /**
     * Verifies the webhook request with default options (legacy scheme rejected).
     *
     * @param rawBody the exact bytes received over the wire
     * @param headers request headers (case-insensitive lookup is performed internally)
     * @param secret  the shared webhook secret
     * @throws WebhookVerificationException if verification fails for any reason
     */
    public static void verify(byte[] rawBody, Map<String, String> headers, String secret) {
        verify(rawBody, headers, secret, new VerifyOptions());
    }

    /**
     * Verifies the webhook request with explicit options.
     *
     * @param rawBody the exact bytes received over the wire
     * @param headers request headers (case-insensitive lookup is performed internally)
     * @param secret  the shared webhook secret
     * @param options tuning knobs (clock override, legacy opt-in, etc.)
     * @throws WebhookVerificationException if verification fails for any reason
     */
    public static void verify(
            byte[] rawBody,
            Map<String, String> headers,
            String secret,
            VerifyOptions options) {

        if (rawBody == null) throw new IllegalArgumentException("rawBody must not be null");
        if (headers == null) throw new IllegalArgumentException("headers must not be null");
        if (secret == null || secret.isEmpty()) throw new IllegalArgumentException("secret must not be null or empty");
        if (options == null) throw new IllegalArgumentException("options must not be null");

        String stellarSig   = getHeader(headers, "Stellar-Signature");
        String stellarTs    = getHeader(headers, "Stellar-Timestamp");
        String legacySig    = firstNonNull(
                getHeader(headers, "X-Webhook-Signature"),
                getHeader(headers, "X-Stellar-Tags-Signature"));
        String legacyTs     = getHeader(headers, "X-Webhook-Timestamp");

        // Prefer the primary scheme when its headers are present.
        if (stellarSig != null) {
            String timestamp = coalesce(stellarTs, legacyTs);
            if (timestamp == null) {
                throw new WebhookVerificationException(
                        VerificationError.MISSING_TIMESTAMP,
                        "Stellar-Timestamp header is missing");
            }
            validateTimestamp(timestamp, options);
            byte[] expected = hmac(secret, (timestamp + ".").getBytes(StandardCharsets.UTF_8), rawBody);
            byte[] received = hexDecode(stellarSig, VerificationError.INVALID_SIGNATURE);
            if (!MessageDigest.isEqual(expected, received)) {
                throw new WebhookVerificationException(
                        VerificationError.INVALID_SIGNATURE,
                        "Stellar-Signature does not match");
            }
            return;
        }

        // Fall back to legacy scheme only when explicitly enabled.
        if (legacySig != null && options.isAcceptLegacy()) {
            // Best-effort freshness check using legacy timestamp when available.
            String timestamp = coalesce(legacyTs, stellarTs);
            if (timestamp != null) {
                validateTimestamp(timestamp, options);
            }
            byte[] expected = hmacBody(secret, rawBody);
            byte[] received = hexDecode(legacySig, VerificationError.INVALID_SIGNATURE);
            if (!MessageDigest.isEqual(expected, received)) {
                throw new WebhookVerificationException(
                        VerificationError.INVALID_SIGNATURE,
                        "X-Webhook-Signature does not match");
            }
            return;
        }

        // No usable signature header found.
        throw new WebhookVerificationException(
                VerificationError.MISSING_SIGNATURE,
                "No recognisable signature header found (Stellar-Signature or, when legacy is enabled, X-Webhook-Signature)");
    }

    // -------------------------------------------------------------------------
    // Internal helpers
    // -------------------------------------------------------------------------

    private static void validateTimestamp(String isoTimestamp, VerifyOptions options) {
        Instant ts;
        try {
            ts = Instant.parse(isoTimestamp);
        } catch (DateTimeParseException e) {
            throw new WebhookVerificationException(
                    VerificationError.INVALID_TIMESTAMP,
                    "Cannot parse timestamp: " + isoTimestamp);
        }

        Instant now = options.getNow() != null ? options.getNow() : Instant.now();
        long diffSeconds = now.getEpochSecond() - ts.getEpochSecond();

        if (diffSeconds > MAX_AGE_SECONDS) {
            throw new WebhookVerificationException(
                    VerificationError.TIMESTAMP_EXPIRED,
                    "Timestamp is older than " + MAX_AGE_SECONDS + " seconds — possible replay attack");
        }
        if (-diffSeconds > MAX_FUTURE_SECONDS) {
            throw new WebhookVerificationException(
                    VerificationError.TIMESTAMP_TOO_FAR_IN_FUTURE,
                    "Timestamp is more than " + MAX_FUTURE_SECONDS + " seconds in the future");
        }
    }

    /**
     * Computes HMAC-SHA256 over one or more byte-array segments concatenated in
     * order. Using multi-segment update avoids creating a temporary array.
     */
    static byte[] hmac(String secret, byte[]... segments) {
        try {
            Mac mac = Mac.getInstance(HMAC_ALGO);
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), HMAC_ALGO));
            for (byte[] seg : segments) {
                mac.update(seg);
            }
            return mac.doFinal();
        } catch (NoSuchAlgorithmException | InvalidKeyException e) {
            throw new IllegalStateException("HmacSHA256 unavailable", e);
        }
    }

    private static byte[] hmacBody(String secret, byte[] body) {
        return hmac(secret, body);
    }

    private static byte[] hexDecode(String hex, VerificationError errorCode) {
        try {
            return HexFormat.of().parseHex(hex);
        } catch (IllegalArgumentException e) {
            throw new WebhookVerificationException(errorCode, "Malformed hex in signature: " + e.getMessage());
        }
    }

    /** Case-insensitive header lookup. */
    private static String getHeader(Map<String, String> headers, String name) {
        for (Map.Entry<String, String> entry : headers.entrySet()) {
            if (name.equalsIgnoreCase(entry.getKey())) {
                return entry.getValue();
            }
        }
        return null;
    }

    private static String coalesce(String a, String b) {
        return a != null ? a : b;
    }

    private static String firstNonNull(String a, String b) {
        return a != null ? a : b;
    }
}
