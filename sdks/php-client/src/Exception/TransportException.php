<?php

declare(strict_types=1);

namespace StellarTags\Client\Exception;

/**
 * Thrown when the underlying PSR-18 HTTP client fails at the transport level.
 */
final class TransportException extends StellarTagsException
{
}
