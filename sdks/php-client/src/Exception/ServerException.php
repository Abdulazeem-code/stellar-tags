<?php

declare(strict_types=1);

namespace StellarTags\Client\Exception;

/**
 * Thrown when the Stellar Tags API returns an HTTP 5xx server or upstream failure.
 */
final class ServerException extends ApiException
{
}
