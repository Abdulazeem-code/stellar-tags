<?php

declare(strict_types=1);

namespace StellarTags\Client\Exception;

/**
 * Thrown when the Stellar Tags API returns a non-2xx HTTP response.
 */
class ApiException extends StellarTagsException
{
    /**
     * @param list<array{field: string, message: string}> $details
     */
    public function __construct(
        string $message,
        private readonly int $statusCode,
        private readonly ?string $errorCode = null,
        private readonly array $details = [],
        private readonly ?string $correlationId = null,
        private readonly ?string $referenceId = null,
        ?\Throwable $previous = null,
    ) {
        parent::__construct($message, $statusCode, $previous);
    }

    public function getStatusCode(): int
    {
        return $this->statusCode;
    }

    public function getErrorCode(): ?string
    {
        return $this->errorCode;
    }

    /**
     * @return list<array{field: string, message: string}>
     */
    public function getDetails(): array
    {
        return $this->details;
    }

    public function getCorrelationId(): ?string
    {
        return $this->correlationId;
    }

    public function getReferenceId(): ?string
    {
        return $this->referenceId;
    }
}
