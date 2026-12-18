<?php

declare(strict_types=1);

namespace StellarTags\Client;

use InvalidArgumentException;
use JsonException;
use Psr\Http\Client\ClientExceptionInterface;
use Psr\Http\Client\ClientInterface;
use Psr\Http\Message\RequestFactoryInterface;
use StellarTags\Client\Exception\ApiException;
use StellarTags\Client\Exception\InvalidResponseException;
use StellarTags\Client\Exception\NotFoundException;
use StellarTags\Client\Exception\RateLimitedException;
use StellarTags\Client\Exception\ServerException;
use StellarTags\Client\Exception\TransportException;
use StellarTags\Client\Model\FederationRecord;
use StellarTags\Client\Model\LookupResult;
use StellarTags\Client\Model\PaymentRequest;

/**
 * Read-only PSR-18 client for the Stellar Tags public API.
 *
 * Requires no secrets or signing keys; works with any PSR-18 HTTP client
 * and PSR-17 RequestFactoryInterface (for example Guzzle).
 */
final class StellarTagsClient
{
    public const DEFAULT_BASE_URL = 'https://stellar-tags.onrender.com';

    private readonly string $baseUrl;

    public function __construct(
        private readonly ClientInterface $httpClient,
        private readonly RequestFactoryInterface $requestFactory,
        string $baseUrl = self::DEFAULT_BASE_URL,
    ) {
        $trimmed = rtrim(trim($baseUrl), '/');
        if ($trimmed === '') {
            throw new InvalidArgumentException('baseUrl cannot be empty');
        }
        $this->baseUrl = $trimmed;
    }

    /**
     * Resolve a Stellar Tag (name*domain) via GET /federation?q=<tag>&type=name.
     */
    public function resolveTag(string $tag): FederationRecord
    {
        $tag = trim($tag);
        if ($tag === '') {
            throw new InvalidArgumentException('tag cannot be empty');
        }

        $query = http_build_query(['q' => $tag, 'type' => 'name'], '', '&', PHP_QUERY_RFC3986);
        $data = $this->getJson('/federation?' . $query);

        return FederationRecord::fromArray($data);
    }

    /**
     * Reverse-resolve a Stellar account ID (G...) via GET /federation?q=<id>&type=id.
     */
    public function resolveAccountId(string $accountId): FederationRecord
    {
        $accountId = trim($accountId);
        if ($accountId === '') {
            throw new InvalidArgumentException('accountId cannot be empty');
        }

        $query = http_build_query(['q' => $accountId, 'type' => 'id'], '', '&', PHP_QUERY_RFC3986);
        $data = $this->getJson('/federation?' . $query);

        return FederationRecord::fromArray($data);
    }

    /**
     * Look up the primary Stellar Tag for an address via GET /lookup?address=<G...>.
     */
    public function lookupAddress(string $address): LookupResult
    {
        $address = trim($address);
        if ($address === '') {
            throw new InvalidArgumentException('address cannot be empty');
        }

        $query = http_build_query(['address' => $address], '', '&', PHP_QUERY_RFC3986);
        $data = $this->getJson('/lookup?' . $query);

        return LookupResult::fromArray($data);
    }

    /**
     * Fetch a payment request by ID via GET /payment-requests/:id.
     */
    public function getPaymentRequest(string $id): PaymentRequest
    {
        $id = trim($id);
        if ($id === '') {
            throw new InvalidArgumentException('id cannot be empty');
        }

        $envelope = $this->getJson('/payment-requests/' . rawurlencode($id));
        if (!isset($envelope['data']) || !is_array($envelope['data'])) {
            throw new InvalidResponseException('Payment request response is missing data object');
        }

        /** @var array<string, mixed> $record */
        $record = $envelope['data'];

        return PaymentRequest::fromArray($record);
    }

    /**
     * @return array<string, mixed>
     */
    private function getJson(string $pathAndQuery): array
    {
        $request = $this->requestFactory
            ->createRequest('GET', $this->baseUrl . $pathAndQuery)
            ->withHeader('Accept', 'application/json');

        try {
            $response = $this->httpClient->sendRequest($request);
        } catch (ClientExceptionInterface $e) {
            throw new TransportException('HTTP request failed: ' . $e->getMessage(), 0, $e);
        }

        $status = $response->getStatusCode();
        $rawBody = (string) $response->getBody();

        if ($status < 200 || $status >= 300) {
            throw $this->buildApiException($status, $response->getReasonPhrase(), $rawBody);
        }

        try {
            $decoded = json_decode($rawBody, true, 512, JSON_THROW_ON_ERROR);
        } catch (JsonException $e) {
            throw new InvalidResponseException('Invalid JSON response from Stellar Tags API', $status, $e);
        }

        if (!is_array($decoded)) {
            throw new InvalidResponseException('Expected JSON object from Stellar Tags API', $status);
        }

        /** @var array<string, mixed> $decoded */
        return $decoded;
    }

    private function buildApiException(int $status, string $reasonPhrase, string $rawBody): ApiException
    {
        $errorCode = null;
        $message = $reasonPhrase !== '' ? $reasonPhrase : 'HTTP error ' . $status;
        /** @var list<array{field: string, message: string}> $details */
        $details = [];
        $correlationId = null;
        $referenceId = null;

        try {
            $decoded = json_decode($rawBody, true, 512, JSON_THROW_ON_ERROR);
        } catch (JsonException) {
            $decoded = null;
        }

        if (is_array($decoded)) {
            if (isset($decoded['correlation_id']) && is_string($decoded['correlation_id'])) {
                $correlationId = $decoded['correlation_id'];
            }
            if (isset($decoded['reference_id']) && is_string($decoded['reference_id'])) {
                $referenceId = $decoded['reference_id'];
            }
            if (isset($decoded['error']) && is_array($decoded['error'])) {
                $errObj = $decoded['error'];
                if (isset($errObj['code']) && is_string($errObj['code'])) {
                    $errorCode = $errObj['code'];
                }
                if (isset($errObj['message']) && is_string($errObj['message']) && $errObj['message'] !== '') {
                    $message = $errObj['message'];
                }
                if (isset($errObj['details']) && is_array($errObj['details'])) {
                    $details = $this->extractDetails($errObj['details']);
                }
            } elseif (isset($decoded['errors']) && is_array($decoded['errors'])) {
                $details = $this->extractDetails($decoded['errors']);
                if ($details !== []) {
                    $message = $details[0]['message'];
                }
            }
        }

        if ($status === 404) {
            return new NotFoundException($message, $status, $errorCode, $details, $correlationId, $referenceId);
        }
        if ($status === 429) {
            return new RateLimitedException($message, $status, $errorCode, $details, $correlationId, $referenceId);
        }
        if ($status >= 500) {
            return new ServerException($message, $status, $errorCode, $details, $correlationId, $referenceId);
        }

        return new ApiException($message, $status, $errorCode, $details, $correlationId, $referenceId);
    }

    /**
     * @param array<mixed> $rawDetails
     * @return list<array{field: string, message: string}>
     */
    private function extractDetails(array $rawDetails): array
    {
        $out = [];
        foreach ($rawDetails as $item) {
            if (is_array($item)
                && isset($item['field'], $item['message'])
                && is_string($item['field'])
                && is_string($item['message'])
            ) {
                $out[] = ['field' => $item['field'], 'message' => $item['message']];
            }
        }
        return $out;
    }
}
