package com.stellartags.webhook;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Unit tests for {@link WebhookVerifier}.
 *
 * <p>The standard vector set covers the same cases as the Node and Python SDKs:
 * valid primary signature, timestamp boundary conditions, legacy opt-in, bad
 * signatures, missing headers, and constant-time comparison (via error code).
 */
class WebhookVerifierTest {

    // -------------------------------------------------------------------------
    // Shared test fixtures
    // -------------------------------------------------------------------------

    private static final String SECRET = "whsec_test_secret_key";
    private static final byte[] BODY = "{\"event\":\"payment.created\",\"id\":\"evt_123\",\"amount\":42}"
            .getBytes(StandardCharsets.UTF_8);
    private static final String TIMESTAMP = "2024-01-15T12:00:00.000Z";

    /** Computes the expected Stellar-Signature for the fixture above. */
    private static String stellarSig(String timestamp, byte[] body, String secret) {
        byte[] raw = WebhookVerifier.hmac(
                secret,
                (timestamp + ".").getBytes(StandardCharsets.UTF_8),
                body);
        return HexFormat.of().formatHex(raw);
    }

    /** Computes the expected X-Webhook-Signature for the fixture above. */
    private static String legacySig(byte[] body, String secret) {
        byte[] raw = WebhookVerifier.hmac(secret, body);
        return HexFormat.of().formatHex(raw);
    }

    /** Returns an Instant that makes TIMESTAMP appear fresh. */
    private static Instant nowFor(String isoTimestamp) {
        return Instant.parse(isoTimestamp).plusSeconds(10);
    }

    // -------------------------------------------------------------------------
    // Vector 1: valid primary Stellar-Signature
    // -------------------------------------------------------------------------

    @Test
    void validPrimarySignature_passes() {
        Map<String, String> headers = Map.of(
                "Stellar-Signature", stellarSig(TIMESTAMP, BODY, SECRET),
                "Stellar-Timestamp", TIMESTAMP);
        VerifyOptions opts = new VerifyOptions().setNow(nowFor(TIMESTAMP));

        assertDoesNotThrow(() -> WebhookVerifier.verify(BODY, headers, SECRET, opts));
    }

    // -------------------------------------------------------------------------
    // Vector 2: tampered body is rejected
    // -------------------------------------------------------------------------

    @Test
    void tamperedBody_throwsInvalidSignature() {
        Map<String, String> headers = Map.of(
                "Stellar-Signature", stellarSig(TIMESTAMP, BODY, SECRET),
                "Stellar-Timestamp", TIMESTAMP);
        byte[] tampered = "{\"event\":\"payment.created\",\"id\":\"evt_123\",\"amount\":9999}"
                .getBytes(StandardCharsets.UTF_8);
        VerifyOptions opts = new VerifyOptions().setNow(nowFor(TIMESTAMP));

        WebhookVerificationException ex = assertThrows(
                WebhookVerificationException.class,
                () -> WebhookVerifier.verify(tampered, headers, SECRET, opts));
        assertEquals(VerificationError.INVALID_SIGNATURE, ex.getError());
    }

    // -------------------------------------------------------------------------
    // Vector 3: wrong secret is rejected
    // -------------------------------------------------------------------------

    @Test
    void wrongSecret_throwsInvalidSignature() {
        Map<String, String> headers = Map.of(
                "Stellar-Signature", stellarSig(TIMESTAMP, BODY, "wrong_secret"),
                "Stellar-Timestamp", TIMESTAMP);
        VerifyOptions opts = new VerifyOptions().setNow(nowFor(TIMESTAMP));

        WebhookVerificationException ex = assertThrows(
                WebhookVerificationException.class,
                () -> WebhookVerifier.verify(BODY, headers, SECRET, opts));
        assertEquals(VerificationError.INVALID_SIGNATURE, ex.getError());
    }

    // -------------------------------------------------------------------------
    // Vector 4: timestamp exactly at the 5-minute boundary
    // -------------------------------------------------------------------------

    @Test
    void timestampExactlyAtBoundary_passes() {
        // nowFor returns timestamp + 10 s; use timestamp + 300 s exactly.
        Instant now = Instant.parse(TIMESTAMP).plusSeconds(300);
        Map<String, String> headers = Map.of(
                "Stellar-Signature", stellarSig(TIMESTAMP, BODY, SECRET),
                "Stellar-Timestamp", TIMESTAMP);
        VerifyOptions opts = new VerifyOptions().setNow(now);

        assertDoesNotThrow(() -> WebhookVerifier.verify(BODY, headers, SECRET, opts));
    }

    // -------------------------------------------------------------------------
    // Vector 5: timestamp 1 second past the 5-minute window → TIMESTAMP_EXPIRED
    // -------------------------------------------------------------------------

    @Test
    void expiredTimestamp_throwsTimestampExpired() {
        Instant now = Instant.parse(TIMESTAMP).plusSeconds(301);
        Map<String, String> headers = Map.of(
                "Stellar-Signature", stellarSig(TIMESTAMP, BODY, SECRET),
                "Stellar-Timestamp", TIMESTAMP);
        VerifyOptions opts = new VerifyOptions().setNow(now);

        WebhookVerificationException ex = assertThrows(
                WebhookVerificationException.class,
                () -> WebhookVerifier.verify(BODY, headers, SECRET, opts));
        assertEquals(VerificationError.TIMESTAMP_EXPIRED, ex.getError());
    }

    // -------------------------------------------------------------------------
    // Vector 6: timestamp 61 seconds in the future → TIMESTAMP_TOO_FAR_IN_FUTURE
    // -------------------------------------------------------------------------

    @Test
    void futureTsExceedingSkew_throwsTimestampTooFarInFuture() {
        Instant now = Instant.parse(TIMESTAMP).minusSeconds(61);
        Map<String, String> headers = Map.of(
                "Stellar-Signature", stellarSig(TIMESTAMP, BODY, SECRET),
                "Stellar-Timestamp", TIMESTAMP);
        VerifyOptions opts = new VerifyOptions().setNow(now);

        WebhookVerificationException ex = assertThrows(
                WebhookVerificationException.class,
                () -> WebhookVerifier.verify(BODY, headers, SECRET, opts));
        assertEquals(VerificationError.TIMESTAMP_TOO_FAR_IN_FUTURE, ex.getError());
    }

    // -------------------------------------------------------------------------
    // Vector 7: timestamp exactly 1 minute in the future → passes
    // -------------------------------------------------------------------------

    @Test
    void futureTsAtExactSkewBoundary_passes() {
        Instant now = Instant.parse(TIMESTAMP).minusSeconds(60);
        Map<String, String> headers = Map.of(
                "Stellar-Signature", stellarSig(TIMESTAMP, BODY, SECRET),
                "Stellar-Timestamp", TIMESTAMP);
        VerifyOptions opts = new VerifyOptions().setNow(now);

        assertDoesNotThrow(() -> WebhookVerifier.verify(BODY, headers, SECRET, opts));
    }

    // -------------------------------------------------------------------------
    // Vector 8: missing Stellar-Timestamp → MISSING_TIMESTAMP
    // -------------------------------------------------------------------------

    @Test
    void missingTimestamp_throwsMissingTimestamp() {
        Map<String, String> headers = Map.of(
                "Stellar-Signature", stellarSig(TIMESTAMP, BODY, SECRET));

        WebhookVerificationException ex = assertThrows(
                WebhookVerificationException.class,
                () -> WebhookVerifier.verify(BODY, headers, SECRET));
        assertEquals(VerificationError.MISSING_TIMESTAMP, ex.getError());
    }

    // -------------------------------------------------------------------------
    // Vector 9: missing signature headers → MISSING_SIGNATURE
    // -------------------------------------------------------------------------

    @Test
    void noSignatureHeader_throwsMissingSignature() {
        Map<String, String> headers = Map.of("Stellar-Timestamp", TIMESTAMP);

        WebhookVerificationException ex = assertThrows(
                WebhookVerificationException.class,
                () -> WebhookVerifier.verify(BODY, headers, SECRET));
        assertEquals(VerificationError.MISSING_SIGNATURE, ex.getError());
    }

    // -------------------------------------------------------------------------
    // Vector 10: empty headers → MISSING_SIGNATURE
    // -------------------------------------------------------------------------

    @Test
    void emptyHeaders_throwsMissingSignature() {
        WebhookVerificationException ex = assertThrows(
                WebhookVerificationException.class,
                () -> WebhookVerifier.verify(BODY, Map.of(), SECRET));
        assertEquals(VerificationError.MISSING_SIGNATURE, ex.getError());
    }

    // -------------------------------------------------------------------------
    // Vector 11: legacy X-Webhook-Signature rejected by default
    // -------------------------------------------------------------------------

    @Test
    void legacySigRejectedByDefault() {
        Map<String, String> headers = Map.of(
                "X-Webhook-Signature", legacySig(BODY, SECRET));

        WebhookVerificationException ex = assertThrows(
                WebhookVerificationException.class,
                () -> WebhookVerifier.verify(BODY, headers, SECRET));
        assertEquals(VerificationError.MISSING_SIGNATURE, ex.getError());
    }

    // -------------------------------------------------------------------------
    // Vector 12: legacy X-Webhook-Signature accepted when opted in
    // -------------------------------------------------------------------------

    @Test
    void legacySig_acceptedWhenOptedIn() {
        Map<String, String> headers = Map.of(
                "X-Webhook-Signature", legacySig(BODY, SECRET));
        VerifyOptions opts = new VerifyOptions().setAcceptLegacy(true);

        assertDoesNotThrow(() -> WebhookVerifier.verify(BODY, headers, SECRET, opts));
    }

    // -------------------------------------------------------------------------
    // Vector 13: legacy X-Stellar-Tags-Signature alias accepted when opted in
    // -------------------------------------------------------------------------

    @Test
    void legacyAliasSig_acceptedWhenOptedIn() {
        Map<String, String> headers = Map.of(
                "X-Stellar-Tags-Signature", legacySig(BODY, SECRET));
        VerifyOptions opts = new VerifyOptions().setAcceptLegacy(true);

        assertDoesNotThrow(() -> WebhookVerifier.verify(BODY, headers, SECRET, opts));
    }

    // -------------------------------------------------------------------------
    // Vector 14: Stellar-Signature preferred over legacy even when both present
    // -------------------------------------------------------------------------

    @Test
    void primaryPreferredOverLegacy() {
        Map<String, String> headers = Map.of(
                "Stellar-Signature", stellarSig(TIMESTAMP, BODY, SECRET),
                "Stellar-Timestamp", TIMESTAMP,
                "X-Webhook-Signature", "deadbeef"); // garbage legacy sig
        VerifyOptions opts = new VerifyOptions()
                .setNow(nowFor(TIMESTAMP))
                .setAcceptLegacy(true);

        // Should succeed using primary scheme, ignoring the bad legacy sig.
        assertDoesNotThrow(() -> WebhookVerifier.verify(BODY, headers, SECRET, opts));
    }

    // -------------------------------------------------------------------------
    // Vector 15: header lookup is case-insensitive
    // -------------------------------------------------------------------------

    @Test
    void headerLookup_isCaseInsensitive() {
        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("stellar-signature", stellarSig(TIMESTAMP, BODY, SECRET));
        headers.put("STELLAR-TIMESTAMP", TIMESTAMP);
        VerifyOptions opts = new VerifyOptions().setNow(nowFor(TIMESTAMP));

        assertDoesNotThrow(() -> WebhookVerifier.verify(BODY, headers, SECRET, opts));
    }

    // -------------------------------------------------------------------------
    // Vector 16: unparseable timestamp → INVALID_TIMESTAMP
    // -------------------------------------------------------------------------

    @Test
    void unparseableTimestamp_throwsInvalidTimestamp() {
        Map<String, String> headers = Map.of(
                "Stellar-Signature", stellarSig(TIMESTAMP, BODY, SECRET),
                "Stellar-Timestamp", "not-a-timestamp");

        WebhookVerificationException ex = assertThrows(
                WebhookVerificationException.class,
                () -> WebhookVerifier.verify(BODY, headers, SECRET));
        assertEquals(VerificationError.INVALID_TIMESTAMP, ex.getError());
    }

    // -------------------------------------------------------------------------
    // Vector 17: Stellar-Timestamp falls back to X-Webhook-Timestamp
    // -------------------------------------------------------------------------

    @Test
    void legacyTimestampHeader_acceptedAsFallback() {
        Map<String, String> headers = Map.of(
                "Stellar-Signature", stellarSig(TIMESTAMP, BODY, SECRET),
                "X-Webhook-Timestamp", TIMESTAMP);  // no Stellar-Timestamp
        VerifyOptions opts = new VerifyOptions().setNow(nowFor(TIMESTAMP));

        assertDoesNotThrow(() -> WebhookVerifier.verify(BODY, headers, SECRET, opts));
    }

    // -------------------------------------------------------------------------
    // Vector 18: empty body is a valid payload
    // -------------------------------------------------------------------------

    @Test
    void emptyBody_validSignature_passes() {
        byte[] emptyBody = new byte[0];
        String sig = stellarSig(TIMESTAMP, emptyBody, SECRET);
        Map<String, String> headers = Map.of(
                "Stellar-Signature", sig,
                "Stellar-Timestamp", TIMESTAMP);
        VerifyOptions opts = new VerifyOptions().setNow(nowFor(TIMESTAMP));

        assertDoesNotThrow(() -> WebhookVerifier.verify(emptyBody, headers, SECRET, opts));
    }

    // -------------------------------------------------------------------------
    // Vector 19: null rawBody → IllegalArgumentException (not a verification error)
    // -------------------------------------------------------------------------

    @Test
    void nullRawBody_throwsIllegalArgument() {
        Map<String, String> headers = Map.of(
                "Stellar-Signature", "abc",
                "Stellar-Timestamp", TIMESTAMP);

        assertThrows(IllegalArgumentException.class,
                () -> WebhookVerifier.verify(null, headers, SECRET));
    }

    // -------------------------------------------------------------------------
    // Vector 20: null secret → IllegalArgumentException
    // -------------------------------------------------------------------------

    @Test
    void nullSecret_throwsIllegalArgument() {
        Map<String, String> headers = Map.of(
                "Stellar-Signature", "abc",
                "Stellar-Timestamp", TIMESTAMP);

        assertThrows(IllegalArgumentException.class,
                () -> WebhookVerifier.verify(BODY, headers, null));
    }

    // -------------------------------------------------------------------------
    // Vector 21: malformed hex in signature header
    // -------------------------------------------------------------------------

    @Test
    void malformedHexSignature_throwsInvalidSignature() {
        Map<String, String> headers = Map.of(
                "Stellar-Signature", "ZZZNOTVALIDHEX",
                "Stellar-Timestamp", TIMESTAMP);
        VerifyOptions opts = new VerifyOptions().setNow(nowFor(TIMESTAMP));

        WebhookVerificationException ex = assertThrows(
                WebhookVerificationException.class,
                () -> WebhookVerifier.verify(BODY, headers, SECRET, opts));
        assertEquals(VerificationError.INVALID_SIGNATURE, ex.getError());
    }

    // -------------------------------------------------------------------------
    // Vector 22: legacy scheme with freshness enforcement via X-Webhook-Timestamp
    // -------------------------------------------------------------------------

    @Test
    void legacyScheme_expiredTimestamp_throwsTimestampExpired() {
        Instant now = Instant.parse(TIMESTAMP).plusSeconds(301);
        Map<String, String> headers = Map.of(
                "X-Webhook-Signature", legacySig(BODY, SECRET),
                "X-Webhook-Timestamp", TIMESTAMP);
        VerifyOptions opts = new VerifyOptions()
                .setAcceptLegacy(true)
                .setNow(now);

        WebhookVerificationException ex = assertThrows(
                WebhookVerificationException.class,
                () -> WebhookVerifier.verify(BODY, headers, SECRET, opts));
        assertEquals(VerificationError.TIMESTAMP_EXPIRED, ex.getError());
    }
}
