<?php

declare(strict_types=1);

namespace StellarTags\WebhookVerify;

use Psr\Clock\ClockInterface;
use Psr\Http\Message\ResponseFactoryInterface;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use Psr\Http\Server\MiddlewareInterface;
use Psr\Http\Server\RequestHandlerInterface;

/**
 * PSR-15 middleware that verifies incoming Stellar Tags webhook requests.
 *
 * On success, the verified JSON payload is stored on the request attribute
 * (default: "stellar_tags_webhook_payload") and the request is forwarded to the
 * next handler. On failure, a 401 Unauthorized JSON response is returned.
 */
final class Psr15WebhookMiddleware implements MiddlewareInterface
{
    public const DEFAULT_ATTRIBUTE_NAME = 'stellar_tags_webhook_payload';

    public function __construct(
        private readonly string $secret,
        private readonly ResponseFactoryInterface $responseFactory,
        private readonly int $toleranceSeconds = WebhookVerifier::DEFAULT_TOLERANCE_SECONDS,
        private readonly ?ClockInterface $clock = null,
        private readonly bool $allowLegacy = false,
        private readonly string $attributeName = self::DEFAULT_ATTRIBUTE_NAME,
    ) {
    }

    public function process(ServerRequestInterface $request, RequestHandlerInterface $handler): ResponseInterface
    {
        $bodyStream = $request->getBody();
        if ($bodyStream->isSeekable()) {
            $bodyStream->rewind();
        }
        $rawBody = $bodyStream->getContents();
        if ($bodyStream->isSeekable()) {
            $bodyStream->rewind();
        }

        try {
            $payload = WebhookVerifier::verify(
                rawBody: $rawBody,
                headers: $request->getHeaders(),
                secret: $this->secret,
                toleranceSeconds: $this->toleranceSeconds,
                clock: $this->clock,
                allowLegacy: $this->allowLegacy,
            );
        } catch (WebhookVerificationException $e) {
            $response = $this->responseFactory->createResponse(401);
            $json = json_encode([
                'valid' => false,
                'reason' => $e->getReason(),
            ], JSON_THROW_ON_ERROR);
            $response->getBody()->write($json);

            return $response->withHeader('Content-Type', 'application/json');
        }

        return $handler->handle($request->withAttribute($this->attributeName, $payload));
    }
}
