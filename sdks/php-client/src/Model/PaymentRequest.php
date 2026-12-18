<?php

declare(strict_types=1);

namespace StellarTags\Client\Model;

use StellarTags\Client\Exception\InvalidResponseException;

/**
 * Payment request record returned by GET /payment-requests/:id.
 */
final class PaymentRequest
{
    public const STATUS_PENDING = 'pending';
    public const STATUS_PAID = 'paid';
    public const STATUS_EXPIRED = 'expired';
    public const STATUS_CANCELLED = 'cancelled';

    public function __construct(
        public readonly string $id,
        public readonly string $tag,
        public readonly string $destination,
        public readonly string $amount,
        public readonly string $asset,
        public readonly ?string $memoType,
        public readonly ?string $memo,
        public readonly ?string $description,
        public readonly string $status,
        public readonly ?string $expiresAt,
        public readonly ?string $paidAt,
        public readonly ?string $transactionHash,
        public readonly ?string $createdAt = null,
    ) {
    }

    /**
     * @param array<string, mixed> $data
     */
    public static function fromArray(array $data): self
    {
        foreach (['id', 'tag', 'destination', 'amount', 'asset', 'status'] as $required) {
            if (!isset($data[$required]) || !is_string($data[$required])) {
                throw new InvalidResponseException("Payment request response is missing required field '{$required}'");
            }
        }

        /** @var string $id */
        $id = $data['id'];
        /** @var string $tag */
        $tag = $data['tag'];
        /** @var string $destination */
        $destination = $data['destination'];
        /** @var string $amount */
        $amount = $data['amount'];
        /** @var string $asset */
        $asset = $data['asset'];
        /** @var string $status */
        $status = $data['status'];

        return new self(
            id: $id,
            tag: $tag,
            destination: $destination,
            amount: $amount,
            asset: $asset,
            memoType: isset($data['memoType']) && is_string($data['memoType']) ? $data['memoType'] : null,
            memo: isset($data['memo']) && is_string($data['memo']) ? $data['memo'] : null,
            description: isset($data['description']) && is_string($data['description']) ? $data['description'] : null,
            status: $status,
            expiresAt: isset($data['expiresAt']) && is_string($data['expiresAt']) ? $data['expiresAt'] : null,
            paidAt: isset($data['paidAt']) && is_string($data['paidAt']) ? $data['paidAt'] : null,
            transactionHash: isset($data['transactionHash']) && is_string($data['transactionHash']) ? $data['transactionHash'] : null,
            createdAt: isset($data['createdAt']) && is_string($data['createdAt']) ? $data['createdAt'] : null,
        );
    }
}
