<?php

declare(strict_types=1);

namespace StellarTags\Client\Exception;

/**
 * Thrown when the requested tag, address, or payment request does not exist (HTTP 404).
 */
final class NotFoundException extends ApiException
{
}
