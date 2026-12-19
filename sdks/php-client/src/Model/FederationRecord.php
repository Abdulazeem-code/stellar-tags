<?php

declare(strict_types=1);

namespace StellarTags\Client\Model;

use StellarTags\Client\Exception\InvalidResponseException;

/**
 * SEP-0002 federation lookup record returned by GET /federation.
 */
final class FederationRecord
{
    public function __construct(
        public readonly string $stellarAddress,
        public readonly string $accountId,
        public readonly ?string $memoType = null,
        public readonly ?string $memo = null,
    ) {
    }

    /**
     * @param array<string, mixed> $data
     */
    public static function fromArray(array $data): self
    {
        if (!isset($data['stellar_address']) || !is_string($data['stellar_address'])
            || !isset($data['account_id']) || !is_string($data['account_id'])
        ) {
            throw new InvalidResponseException('Federation response is missing stellar_address or account_id');
        }

        $memoType = isset($data['memo_type']) && is_string($data['memo_type']) ? $data['memo_type'] : null;
        $memo = isset($data['memo']) && is_string($data['memo']) ? $data['memo'] : null;

        return new self(
            stellarAddress: $data['stellar_address'],
            accountId: $data['account_id'],
            memoType: $memoType,
            memo: $memo,
        );
    }
}
