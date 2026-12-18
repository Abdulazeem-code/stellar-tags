<?php

declare(strict_types=1);

namespace StellarTags\WebhookVerify;

use DateTimeImmutable;
use DateTimeInterface;
use DateTimeZone;
use InvalidArgumentException;
use JsonException;
use Psr\Clock\ClockInterface;

/**
 * Timestamp-bound HMAC-SHA256 verifier for Stellar Tags webhooks.
 */
final class WebhookVerifier
{
    public const DEFAULT_TOLERANCE_SECONDS = 300;
    public const FUTURE_SKEW_SECONDS = 60;

    private const SIGNATURE_PATTERN = '/^[a-fA-F0-9]{64}$/';
    private const TIMEZONE_SUFFIX_PATTERN = '/(?:[zZ]|[+-]\d{2}:?\d{2})$/';

    /**
     * Verify a raw webhook request body and return its decoded JSON object payload.
     *
     * Always pass the exact raw request bytes as received over the wire — never
     * re-serialised JSON.
     *
     * @param string $rawBody Raw HTTP request body bytes.
     * @param array<string, string|array<string|null>|null> $headers HTTP headers (matched case-insensitively).
     * @param string $secret Webhook signing secret.
     * @param int $toleranceSeconds Maximum allowed age in seconds (default 300 / 5 minutes).
     * @param ClockInterface|null $clock Optional PSR-20 clock for deterministic time injection.
     * @param bool $allowLegacy Whether to accept the legacy body-only X-Webhook-Signature header.
     * @param DateTimeInterface|null $now Optional explicit current time override (takes precedence over $clock).
     *
     * @return array<string, mixed>
     *
     * @throws InvalidArgumentException If $toleranceSeconds is negative.
     * @throws WebhookVerificationException If headers, timestamp, signature, or payload are invalid.
     */
    public static function verify(
        string $rawBody,
        array $headers,
        string $secret,
        int $toleranceSeconds = self::DEFAULT_TOLERANCE_SECONDS,
        ?ClockInterface $clock = null,
        bool $allowLegacy = false,
        ?DateTimeInterface $now = null,
    ): array {
        if ($toleranceSeconds < 0) {
            throw new InvalidArgumentException('toleranceSeconds must be non-negative');
        }

        $utc = new DateTimeZone('UTC');
        if ($now !== null) {
            $currentTime = DateTimeImmutable::createFromInterface($now)->setTimezone($utc);
        } elseif ($clock !== null) {
            $currentTime = $clock->now()->setTimezone($utc);
        } else {
            $currentTime = new DateTimeImmutable('now', $utc);
        }

        $signature = self::headerValue($headers, 'stellar-signature');
        $timestamp = self::headerValue($headers, 'stellar-timestamp')
            ?? self::headerValue($headers, 'x-webhook-timestamp');

        if ($signature !== null && $timestamp !== null) {
            self::verifyFreshness($timestamp, $currentTime, $toleranceSeconds);
            self::verifySignature($secret, $timestamp . '.' . $rawBody, $signature);
        } else {
            if (!$allowLegacy) {
                throw new WebhookVerificationException(WebhookVerificationException::REASON_MISSING_HEADER);
            }

            $legacySignature = self::headerValue($headers, 'x-webhook-signature')
                ?? self::headerValue($headers, 'x-stellar-tags-signature');
            if ($legacySignature === null) {
                throw new WebhookVerificationException(WebhookVerificationException::REASON_MISSING_HEADER);
            }

            if ($timestamp !== null) {
                self::verifyFreshness($timestamp, $currentTime, $toleranceSeconds);
            }

            self::verifySignature($secret, $rawBody, $legacySignature);
        }

        return self::decodeJsonObject($rawBody);
    }

    /**
     * @param array<string, string|array<string|null>|null> $headers
     */
    private static function headerValue(array $headers, string $lowercaseName): ?string
    {
        foreach ($headers as $key => $value) {
            if (strtolower($key) !== $lowercaseName) {
                continue;
            }
            if (is_array($value)) {
                $first = reset($value);
                return (is_string($first) && $first !== '') ? $first : null;
            }
            return ($value !== null && $value !== '') ? $value : null;
        }
        return null;
    }

    private static function verifyFreshness(
        string $timestampHeader,
        DateTimeImmutable $now,
        int $toleranceSeconds,
    ): void {
        $timestamp = self::parseIso8601Timestamp($timestampHeader);
        $ageSeconds = self::toFloatSeconds($now) - self::toFloatSeconds($timestamp);

        if ($ageSeconds > (float) $toleranceSeconds) {
            throw new WebhookVerificationException(WebhookVerificationException::REASON_TIMESTAMP_EXPIRED);
        }
        if ($ageSeconds < -(float) self::FUTURE_SKEW_SECONDS) {
            throw new WebhookVerificationException(WebhookVerificationException::REASON_TIMESTAMP_TOO_FAR_IN_FUTURE);
        }
    }

    private static function parseIso8601Timestamp(string $value): DateTimeImmutable
    {
        if (preg_match(self::TIMEZONE_SUFFIX_PATTERN, $value) !== 1) {
            throw new WebhookVerificationException(WebhookVerificationException::REASON_TIMESTAMP_EXPIRED);
        }

        try {
            return (new DateTimeImmutable($value))->setTimezone(new DateTimeZone('UTC'));
        } catch (\Throwable $e) {
            throw new WebhookVerificationException(WebhookVerificationException::REASON_TIMESTAMP_EXPIRED, $e);
        }
    }

    private static function toFloatSeconds(DateTimeImmutable $dt): float
    {
        return (float) $dt->format('U.u');
    }

    private static function verifySignature(string $secret, string $message, string $signature): void
    {
        if (preg_match(self::SIGNATURE_PATTERN, $signature) !== 1) {
            throw new WebhookVerificationException(WebhookVerificationException::REASON_INVALID_SIGNATURE);
        }

        $expected = hash_hmac('sha256', $message, $secret);
        if (!hash_equals($expected, strtolower($signature))) {
            throw new WebhookVerificationException(WebhookVerificationException::REASON_INVALID_SIGNATURE);
        }
    }

    /**
     * @return array<string, mixed>
     */
    private static function decodeJsonObject(string $rawBody): array
    {
        try {
            $asObject = json_decode($rawBody, false, 512, JSON_THROW_ON_ERROR);
            if (!is_object($asObject)) {
                throw new WebhookVerificationException(WebhookVerificationException::REASON_INVALID_PAYLOAD);
            }
            $decoded = json_decode($rawBody, true, 512, JSON_THROW_ON_ERROR);
        } catch (JsonException $e) {
            throw new WebhookVerificationException(WebhookVerificationException::REASON_INVALID_PAYLOAD, $e);
        }

        if (!is_array($decoded)) {
            throw new WebhookVerificationException(WebhookVerificationException::REASON_INVALID_PAYLOAD);
        }

        /** @var array<string, mixed> $decoded */
        return $decoded;
    }
}
