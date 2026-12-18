<?php

declare(strict_types=1);

namespace StellarTags\WebhookVerify\Tests;

use DateTimeImmutable;
use DateTimeZone;
use Nyholm\Psr7\Factory\Psr17Factory;
use PHPUnit\Framework\TestCase;
use Psr\Clock\ClockInterface;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use Psr\Http\Server\RequestHandlerInterface;
use StellarTags\WebhookVerify\Psr15WebhookMiddleware;
use StellarTags\WebhookVerify\WebhookVerificationException;

final class Psr15WebhookMiddlewareTest extends TestCase
{
    private const SECRET = 'whsec_test_middleware_secret';
    private const RAW_BODY = '{"event":"payment.received","event_id":"evt-99"}';
    private const TIMESTAMP = '2026-12-18T12:00:00.000Z';

    private function fixedClock(string $isoUtc): ClockInterface
    {
        $instant = new DateTimeImmutable($isoUtc, new DateTimeZone('UTC'));

        return new class ($instant) implements ClockInterface {
            public function __construct(private readonly DateTimeImmutable $instant)
            {
            }

            public function now(): DateTimeImmutable
            {
                return $this->instant;
            }
        };
    }

    public function testPassesVerifiedPayloadToHandler(): void
    {
        $factory = new Psr17Factory();
        $sig = hash_hmac('sha256', self::TIMESTAMP . '.' . self::RAW_BODY, self::SECRET);

        $request = $factory->createServerRequest('POST', 'https://merchant.example/webhooks/stellar')
            ->withHeader('Stellar-Signature', $sig)
            ->withHeader('Stellar-Timestamp', self::TIMESTAMP)
            ->withBody($factory->createStream(self::RAW_BODY));

        $capturedPayload = null;
        $handler = new class ($factory, $capturedPayload) implements RequestHandlerInterface {
            /** @var mixed */
            public mixed $payload;

            public function __construct(
                private readonly Psr17Factory $factory,
                mixed &$captured,
            ) {
                $this->payload = &$captured;
            }

            public function handle(ServerRequestInterface $request): ResponseInterface
            {
                $this->payload = $request->getAttribute(Psr15WebhookMiddleware::DEFAULT_ATTRIBUTE_NAME);

                return $this->factory->createResponse(200);
            }
        };

        $middleware = new Psr15WebhookMiddleware(
            secret: self::SECRET,
            responseFactory: $factory,
            clock: $this->fixedClock('2026-12-18T12:00:30.000Z'),
        );

        $response = $middleware->process($request, $handler);

        self::assertSame(200, $response->getStatusCode());
        self::assertIsArray($capturedPayload);
        self::assertSame('payment.received', $capturedPayload['event']);
        self::assertSame('evt-99', $capturedPayload['event_id']);
    }

    public function testReturns401JsonOnVerificationFailure(): void
    {
        $factory = new Psr17Factory();
        $request = $factory->createServerRequest('POST', 'https://merchant.example/webhooks/stellar')
            ->withBody($factory->createStream(self::RAW_BODY));

        $handler = new class ($factory) implements RequestHandlerInterface {
            public function __construct(private readonly Psr17Factory $factory)
            {
            }

            public function handle(ServerRequestInterface $request): ResponseInterface
            {
                return $this->factory->createResponse(200);
            }
        };

        $middleware = new Psr15WebhookMiddleware(
            secret: self::SECRET,
            responseFactory: $factory,
            clock: $this->fixedClock('2026-12-18T12:00:30.000Z'),
        );

        $response = $middleware->process($request, $handler);

        self::assertSame(401, $response->getStatusCode());
        self::assertSame('application/json', $response->getHeaderLine('Content-Type'));
        $body = json_decode((string) $response->getBody(), true, 512, JSON_THROW_ON_ERROR);
        self::assertIsArray($body);
        self::assertFalse($body['valid']);
        self::assertSame(WebhookVerificationException::REASON_MISSING_HEADER, $body['reason']);
    }
}
