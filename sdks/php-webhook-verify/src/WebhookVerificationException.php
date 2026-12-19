<?php

declare(strict_types=1);

namespace StellarTags\WebhookVerify;

/**
 * Exception thrown when a Stellar Tags webhook fails signature, timestamp,
 * header, or payload verification.
 */
final class WebhookVerificationException extends \RuntimeException
{
    public const REASON_MISSING_HEADER = 'MISSING_HEADER';
    public const REASON_INVALID_SIGNATURE = 'INVALID_SIGNATURE';
    public const REASON_TIMESTAMP_EXPIRED = 'TIMESTAMP_EXPIRED';
    public const REASON_TIMESTAMP_TOO_FAR_IN_FUTURE = 'TIMESTAMP_TOO_FAR_IN_FUTURE';
    public const REASON_INVALID_PAYLOAD = 'INVALID_PAYLOAD';

    public function __construct(
        private readonly string $reason,
        ?\Throwable $previous = null,
    ) {
        parent::__construct($reason, 0, $previous);
    }

    public function getReason(): string
    {
        return $this->reason;
    }
}
