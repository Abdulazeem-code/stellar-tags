<?php

declare(strict_types=1);

namespace StellarTags\Client\Model;

use StellarTags\Client\Exception\InvalidResponseException;

/**
 * Primary tag lookup result returned by GET /lookup?address=<G...>.
 */
final class LookupResult
{
    public function __construct(
        public readonly string $username,
        public readonly string $address,
    ) {
    }

    /**
     * @param array<string, mixed> $data
     */
    public static function fromArray(array $data): self
    {
        if (!isset($data['username']) || !is_string($data['username'])
            || !isset($data['address']) || !is_string($data['address'])
        ) {
            throw new InvalidResponseException('Lookup response is missing username or address');
        }

        return new self(
            username: $data['username'],
            address: $data['address'],
        );
    }
}
