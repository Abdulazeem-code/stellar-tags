<?php

declare(strict_types=1);

namespace StellarTags\WebhookVerify\Tests;

use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;
use PHPUnit\Framework\TestCase;
use Psr\Clock\ClockInterface;
use StellarTags\WebhookVerify\WebhookVerificationException;
use StellarTags\WebhookVerify\WebhookVerifier;

final class WebhookVerifierTest extends TestCase
{
    private const SECRET = 'whsec_test_secret_placeholder';
    private const RAW_BODY = '{"event":"payment_request.paid","event_id":"req-1-paid","data":{"amount_paid":"25.0000000"}}';
    private const TIMESTAMP = '2026-12-18T12:00:00.000Z';

    private function fixedClock(string $isoUtc): ClockInterface
    {
        $instant = new DateTimeImmutable($isoUtc, new DateTimeZone('UTC'));

        return new class ($instant) implements ClockInterface {
            public function __construct(private readonly DateTimeImmutable $instant)
            {
            }

            public function now(): DateTimeImmutable
            {
                return $this->instant;
            }
        };
    }

    private function signTimestamped(string $rawBody, string $timestamp, string $secret): string
    {
        return hash_hmac('sha256', $timestamp . '.' . $rawBody, $secret);
    }

    public function testValidSignatureAndCaseInsensitiveHeaders(): void
    {
        $sig = $this->signTimestamped(self::RAW_BODY, self::TIMESTAMP, self::SECRET);
        $headers = [
            'stellar-signature' => strtoupper($sig),
            'STELLAR-TIMESTAMP' => self::TIMESTAMP,
        ];

        $payload = WebhookVerifier::verify(
            rawBody: self::RAW_BODY,
            headers: $headers,
            secret: self::SECRET,
            clock: $this->fixedClock('2026-12-18T12:02:00.000Z'),
        );

        self::assertSame('payment_request.paid', $payload['event']);
        self::assertSame('req-1-paid', $payload['event_id']);
    }

    public function testWrongSecretIsRejected(): void
    {
        $sig = $this->signTimestamped(self::RAW_BODY, self::TIMESTAMP, 'wrong-secret');

        try {
            WebhookVerifier::verify(
                rawBody: self::RAW_BODY,
                headers: [
                    'Stellar-Signature' => $sig,
                    'Stellar-Timestamp' => self::TIMESTAMP,
                ],
                secret: self::SECRET,
                clock: $this->fixedClock('2026-12-18T12:00:10.000Z'),
            );
            self::fail('Expected WebhookVerificationException');
        } catch (WebhookVerificationException $e) {
            self::assertSame(WebhookVerificationException::REASON_INVALID_SIGNATURE, $e->getReason());
        }
    }

    public function testModifiedBodyIsRejected(): void
    {
        $sig = $this->signTimestamped(self::RAW_BODY, self::TIMESTAMP, self::SECRET);
        $tampered = '{"event":"payment_request.paid","event_id":"req-1-paid","data":{"amount_paid":"99.0000000"}}';

        try {
            WebhookVerifier::verify(
                rawBody: $tampered,
                headers: [
                    'Stellar-Signature' => $sig,
                    'Stellar-Timestamp' => self::TIMESTAMP,
                ],
                secret: self::SECRET,
                clock: $this->fixedClock('2026-12-18T12:00:10.000Z'),
            );
            self::fail('Expected WebhookVerificationException');
        } catch (WebhookVerificationException $e) {
            self::assertSame(WebhookVerificationException::REASON_INVALID_SIGNATURE, $e->getReason());
        }
    }

    public function testMissingHeadersAreRejected(): void
    {
        try {
            WebhookVerifier::verify(
                rawBody: self::RAW_BODY,
                headers: [],
                secret: self::SECRET,
                clock: $this->fixedClock('2026-12-18T12:00:10.000Z'),
            );
            self::fail('Expected WebhookVerificationException');
        } catch (WebhookVerificationException $e) {
            self::assertSame(WebhookVerificationException::REASON_MISSING_HEADER, $e->getReason());
        }
    }

    public function testExpiredTimestampIsRejected(): void
    {
        $sig = $this->signTimestamped(self::RAW_BODY, self::TIMESTAMP, self::SECRET);

        try {
            WebhookVerifier::verify(
                rawBody: self::RAW_BODY,
                headers: [
                    'Stellar-Signature' => $sig,
                    'Stellar-Timestamp' => self::TIMESTAMP,
                ],
                secret: self::SECRET,
                toleranceSeconds: 300,
                clock: $this->fixedClock('2026-12-18T12:05:01.000Z'),
            );
            self::fail('Expected WebhookVerificationException');
        } catch (WebhookVerificationException $e) {
            self::assertSame(WebhookVerificationException::REASON_TIMESTAMP_EXPIRED, $e->getReason());
        }
    }

    public function testFutureTimestampIsRejected(): void
    {
        $sig = $this->signTimestamped(self::RAW_BODY, self::TIMESTAMP, self::SECRET);

        try {
            WebhookVerifier::verify(
                rawBody: self::RAW_BODY,
                headers: [
                    'Stellar-Signature' => $sig,
                    'Stellar-Timestamp' => self::TIMESTAMP,
                ],
                secret: self::SECRET,
                clock: $this->fixedClock('2026-12-18T11:58:59.000Z'),
            );
            self::fail('Expected WebhookVerificationException');
        } catch (WebhookVerificationException $e) {
            self::assertSame(WebhookVerificationException::REASON_TIMESTAMP_TOO_FAR_IN_FUTURE, $e->getReason());
        }
    }

    public function testLegacyHeaderRejectedWhenOptInOff(): void
    {
        $legacySig = hash_hmac('sha256', self::RAW_BODY, self::SECRET);

        try {
            WebhookVerifier::verify(
                rawBody: self::RAW_BODY,
                headers: ['X-Webhook-Signature' => $legacySig],
                secret: self::SECRET,
                clock: $this->fixedClock('2026-12-18T12:00:00.000Z'),
                allowLegacy: false,
            );
            self::fail('Expected WebhookVerificationException');
        } catch (WebhookVerificationException $e) {
            self::assertSame(WebhookVerificationException::REASON_MISSING_HEADER, $e->getReason());
        }
    }

    public function testLegacyHeaderAcceptedWhenOptInOn(): void
    {
        $legacySig = hash_hmac('sha256', self::RAW_BODY, self::SECRET);

        $payload = WebhookVerifier::verify(
            rawBody: self::RAW_BODY,
            headers: [
                'x-webhook-signature' => $legacySig,
                'X-Webhook-Timestamp' => self::TIMESTAMP,
            ],
            secret: self::SECRET,
            clock: $this->fixedClock('2026-12-18T12:01:00.000Z'),
            allowLegacy: true,
        );

        self::assertSame('payment_request.paid', $payload['event']);
    }

    public function testInvalidPayloadRejected(): void
    {
        $body = '["not-an-object"]';
        $sig = $this->signTimestamped($body, self::TIMESTAMP, self::SECRET);

        try {
            WebhookVerifier::verify(
                rawBody: $body,
                headers: [
                    'Stellar-Signature' => $sig,
                    'Stellar-Timestamp' => self::TIMESTAMP,
                ],
                secret: self::SECRET,
                clock: $this->fixedClock('2026-12-18T12:00:10.000Z'),
            );
            self::fail('Expected WebhookVerificationException');
        } catch (WebhookVerificationException $e) {
            self::assertSame(WebhookVerificationException::REASON_INVALID_PAYLOAD, $e->getReason());
        }
    }

    public function testNegativeToleranceThrowsInvalidArgument(): void
    {
        $this->expectException(InvalidArgumentException::class);

        WebhookVerifier::verify(
            rawBody: self::RAW_BODY,
            headers: [],
            secret: self::SECRET,
            toleranceSeconds: -1,
        );
    }
}
