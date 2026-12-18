<?php

declare(strict_types=1);

namespace StellarTags\Client\Tests;

use GuzzleHttp\Psr7\HttpFactory;
use GuzzleHttp\Psr7\Response;
use InvalidArgumentException;
use PHPUnit\Framework\TestCase;
use Psr\Http\Client\ClientExceptionInterface;
use Psr\Http\Client\ClientInterface;
use Psr\Http\Message\RequestInterface;
use Psr\Http\Message\ResponseInterface;
use StellarTags\Client\Exception\ApiException;
use StellarTags\Client\Exception\InvalidResponseException;
use StellarTags\Client\Exception\NotFoundException;
use StellarTags\Client\Exception\RateLimitedException;
use StellarTags\Client\Exception\ServerException;
use StellarTags\Client\Exception\TransportException;
use StellarTags\Client\Model\PaymentRequest;
use StellarTags\Client\StellarTagsClient;

final class StellarTagsClientTest extends TestCase
{
    private const TEST_ACCOUNT = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';

    /**
     * @param callable(RequestInterface): ResponseInterface $handler
     */
    private function makeClient(callable $handler, string $baseUrl = 'https://stellar-tags.onrender.com'): StellarTagsClient
    {
        $mockHttp = new class ($handler) implements ClientInterface {
            /** @var callable(RequestInterface): ResponseInterface */
            private $handler;

            /** @param callable(RequestInterface): ResponseInterface $handler */
            public function __construct(callable $handler)
            {
                $this->handler = $handler;
            }

            public function sendRequest(RequestInterface $request): ResponseInterface
            {
                return ($this->handler)($request);
            }
        };

        return new StellarTagsClient($mockHttp, new HttpFactory(), $baseUrl);
    }

    public function testResolveTagSuccess(): void
    {
        $capturedRequest = null;
        $client = $this->makeClient(function (RequestInterface $req) use (&$capturedRequest): ResponseInterface {
            $capturedRequest = $req;

            return new Response(
                200,
                ['Content-Type' => 'application/json'],
                json_encode([
                    'stellar_address' => 'alice*stellartags.xyz',
                    'account_id' => self::TEST_ACCOUNT,
                    'memo_type' => 'text',
                    'memo' => 'inv-42',
                ], JSON_THROW_ON_ERROR),
            );
        });

        $record = $client->resolveTag('alice*stellartags.xyz');

        self::assertInstanceOf(RequestInterface::class, $capturedRequest);
        self::assertSame('GET', $capturedRequest->getMethod());
        self::assertSame('/federation', $capturedRequest->getUri()->getPath());
        self::assertSame('q=alice%2Astellartags.xyz&type=name', $capturedRequest->getUri()->getQuery());
        self::assertSame('application/json', $capturedRequest->getHeaderLine('Accept'));

        self::assertSame('alice*stellartags.xyz', $record->stellarAddress);
        self::assertSame(self::TEST_ACCOUNT, $record->accountId);
        self::assertSame('text', $record->memoType);
        self::assertSame('inv-42', $record->memo);
    }

    public function testResolveAccountIdSuccess(): void
    {
        $capturedRequest = null;
        $client = $this->makeClient(function (RequestInterface $req) use (&$capturedRequest): ResponseInterface {
            $capturedRequest = $req;

            return new Response(
                200,
                ['Content-Type' => 'application/json'],
                json_encode([
                    'stellar_address' => 'alice*stellartags.xyz',
                    'account_id' => self::TEST_ACCOUNT,
                ], JSON_THROW_ON_ERROR),
            );
        });

        $record = $client->resolveAccountId(self::TEST_ACCOUNT);

        self::assertInstanceOf(RequestInterface::class, $capturedRequest);
        self::assertSame('q=' . self::TEST_ACCOUNT . '&type=id', $capturedRequest->getUri()->getQuery());
        self::assertSame('alice*stellartags.xyz', $record->stellarAddress);
        self::assertNull($record->memoType);
        self::assertNull($record->memo);
    }

    public function testLookupAddressSuccess(): void
    {
        $capturedRequest = null;
        $client = $this->makeClient(function (RequestInterface $req) use (&$capturedRequest): ResponseInterface {
            $capturedRequest = $req;

            return new Response(
                200,
                ['Content-Type' => 'application/json'],
                json_encode([
                    'username' => 'alice*stellartags.xyz',
                    'address' => self::TEST_ACCOUNT,
                ], JSON_THROW_ON_ERROR),
            );
        });

        $lookup = $client->lookupAddress(self::TEST_ACCOUNT);

        self::assertInstanceOf(RequestInterface::class, $capturedRequest);
        self::assertSame('/lookup', $capturedRequest->getUri()->getPath());
        self::assertSame('address=' . self::TEST_ACCOUNT, $capturedRequest->getUri()->getQuery());
        self::assertSame('alice*stellartags.xyz', $lookup->username);
        self::assertSame(self::TEST_ACCOUNT, $lookup->address);
    }

    public function testGetPaymentRequestSuccess(): void
    {
        $capturedRequest = null;
        $client = $this->makeClient(function (RequestInterface $req) use (&$capturedRequest): ResponseInterface {
            $capturedRequest = $req;

            return new Response(
                200,
                ['Content-Type' => 'application/json'],
                json_encode([
                    'ok' => true,
                    'data' => [
                        'id' => 'pr-123',
                        'tag' => 'alice*stellartags.xyz',
                        'destination' => self::TEST_ACCOUNT,
                        'amount' => '25.5000000',
                        'asset' => 'XLM',
                        'memoType' => 'text',
                        'memo' => 'invoice-42',
                        'description' => 'Order #42',
                        'status' => 'paid',
                        'expiresAt' => '2026-12-25T12:00:00.000Z',
                        'paidAt' => '2026-12-24T12:05:00.000Z',
                        'transactionHash' => '3389e9f0abc123',
                        'createdAt' => '2026-12-24T12:00:00.000Z',
                    ],
                ], JSON_THROW_ON_ERROR),
            );
        });

        $pr = $client->getPaymentRequest('pr-123');

        self::assertInstanceOf(RequestInterface::class, $capturedRequest);
        self::assertSame('/payment-requests/pr-123', $capturedRequest->getUri()->getPath());
        self::assertSame('pr-123', $pr->id);
        self::assertSame('25.5000000', $pr->amount);
        self::assertSame(PaymentRequest::STATUS_PAID, $pr->status);
        self::assertSame('3389e9f0abc123', $pr->transactionHash);
    }

    public function testNotFound404ThrowsNotFoundException(): void
    {
        $client = $this->makeClient(fn (): ResponseInterface => new Response(
            404,
            ['Content-Type' => 'application/json'],
            '{"success":false,"error":{"code":"NOT_FOUND","message":"Name tag not found"},"correlation_id":"c-404"}',
        ));

        try {
            $client->resolveTag('missing*stellartags.xyz');
            self::fail('Expected NotFoundException');
        } catch (NotFoundException $e) {
            self::assertSame(404, $e->getStatusCode());
            self::assertSame('NOT_FOUND', $e->getErrorCode());
            self::assertSame('Name tag not found', $e->getMessage());
            self::assertSame('c-404', $e->getCorrelationId());
        }
    }

    public function testBadRequest400ThrowsApiExceptionWithDetails(): void
    {
        $client = $this->makeClient(fn (): ResponseInterface => new Response(
            400,
            ['Content-Type' => 'application/json'],
            '{"success":false,"error":{"code":"INVALID_INPUT","message":"Invalid query","details":[{"field":"address","message":"bad address"}]}}',
        ));

        try {
            $client->lookupAddress('bad');
            self::fail('Expected ApiException');
        } catch (ApiException $e) {
            self::assertSame(400, $e->getStatusCode());
            self::assertSame('INVALID_INPUT', $e->getErrorCode());
            self::assertCount(1, $e->getDetails());
            self::assertSame('address', $e->getDetails()[0]['field']);
        }
    }

    public function testRateLimit429ThrowsRateLimitedException(): void
    {
        $client = $this->makeClient(fn (): ResponseInterface => new Response(
            429,
            ['Content-Type' => 'application/json'],
            '{"success":false,"error":{"code":"RATE_LIMITED","message":"Too many requests"}}',
        ));

        $this->expectException(RateLimitedException::class);
        $client->getPaymentRequest('pr-1');
    }

    public function testServerError503ThrowsServerException(): void
    {
        $client = $this->makeClient(fn (): ResponseInterface => new Response(
            503,
            ['Content-Type' => 'application/json'],
            '{"success":false,"error":{"code":"SERVICE_UNAVAILABLE","message":"Database unreachable"},"reference_id":"ref-503"}',
        ));

        try {
            $client->getPaymentRequest('pr-1');
            self::fail('Expected ServerException');
        } catch (ServerException $e) {
            self::assertSame(503, $e->getStatusCode());
            self::assertSame('SERVICE_UNAVAILABLE', $e->getErrorCode());
            self::assertSame('ref-503', $e->getReferenceId());
        }
    }

    public function testTransportErrorThrowsTransportException(): void
    {
        $client = $this->makeClient(function (): ResponseInterface {
            throw new class ('Connection timed out') extends \RuntimeException implements ClientExceptionInterface {
            };
        });

        $this->expectException(TransportException::class);
        $client->resolveTag('alice*stellartags.xyz');
    }

    public function testMalformedJsonThrowsInvalidResponseException(): void
    {
        $client = $this->makeClient(fn (): ResponseInterface => new Response(200, [], 'not-json'));

        $this->expectException(InvalidResponseException::class);
        $client->lookupAddress(self::TEST_ACCOUNT);
    }

    public function testEmptyInputsThrowInvalidArgumentException(): void
    {
        $client = $this->makeClient(fn (): ResponseInterface => new Response(200));

        $this->expectException(InvalidArgumentException::class);
        $client->resolveTag('   ');
    }
}
