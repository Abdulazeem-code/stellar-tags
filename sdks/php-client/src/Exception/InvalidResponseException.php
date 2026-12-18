<?php

declare(strict_types=1);

namespace StellarTags\Client\Exception;

/**
 * Thrown when a 2xx response cannot be decoded into the expected schema.
 */
final class InvalidResponseException extends StellarTagsException
{
}
