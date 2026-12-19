<?php

declare(strict_types=1);

namespace StellarTags\Client\Exception;

/**
 * Thrown when the Stellar Tags API rate limit is exceeded (HTTP 429).
 */
final class RateLimitedException extends ApiException
{
}
