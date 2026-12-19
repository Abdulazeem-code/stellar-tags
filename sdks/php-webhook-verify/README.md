# Stellar Tags PHP Webhook Signature Verification

Composer package `stellar-tags/webhook-verify` for verifying Stellar Tags HMAC-SHA256 webhooks in PHP 8.1+ (plain PHP, WordPress, Laravel, and PSR-15 frameworks).

- Verifies timestamp-bound `Stellar-Signature` (`HMAC-SHA256(secret, Stellar-Timestamp + "." + rawBody)`) in constant time with `hash_equals`.
- Enforces replay protection: rejects timestamps older than 5 minutes (`TIMESTAMP_EXPIRED`) or more than 1 minute in the future (`TIMESTAMP_TOO_FAR_IN_FUTURE`).
- Case-insensitive header matching, configurable tolerance, PSR-20 `ClockInterface` injection, and opt-in legacy `X-Webhook-Signature` support.
- Includes `Psr15WebhookMiddleware` for PSR-15 frameworks (Slim, Mezzio, Laminas, etc.).

## Requirements

- PHP 8.1 or later
- Composer 2

## Installation

```bash
composer require stellar-tags/webhook-verify
```

Copy `.env.example` and configure your testnet webhook secret (never commit real secrets):

```bash
cp .env.example .env
```

## Plain PHP Example

Always verify the **raw request bytes** (`php://input`) — never re-serialise decoded JSON.

```php
<?php

declare(strict_types=1);

require __DIR__ . '/vendor/autoload.php';

use StellarTags\WebhookVerify\WebhookVerificationException;
use StellarTags\WebhookVerify\WebhookVerifier;

$rawBody = file_get_contents('php://input');
if ($rawBody === false) {
    http_response_code(400);
    exit;
}

$headers = function_exists('getallheaders') ? getallheaders() : [];
$secret = getenv('STELLAR_TAGS_WEBHOOK_SECRET') ?: '';

try {
    $payload = WebhookVerifier::verify($rawBody, $headers, $secret);
} catch (WebhookVerificationException $e) {
    http_response_code(401);
    header('Content-Type: application/json');
    echo json_encode(['valid' => false, 'reason' => $e->getReason()]);
    exit;
}

// $payload is the verified associative array decoded from the raw JSON body.
error_log('Verified Stellar Tags event: ' . (string) ($payload['event'] ?? 'unknown'));
http_response_code(200);
```

## Laravel Example

In a Laravel controller, pass `$request->getContent()` (the raw body bytes) and `$request->headers->all()`:

```php
<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use StellarTags\WebhookVerify\WebhookVerificationException;
use StellarTags\WebhookVerify\WebhookVerifier;

final class StellarWebhookController extends Controller
{
    public function __invoke(Request $request): JsonResponse
    {
        try {
            $payload = WebhookVerifier::verify(
                rawBody: $request->getContent(),
                headers: $request->headers->all(),
                secret: (string) config('services.stellar_tags.webhook_secret'),
            );
        } catch (WebhookVerificationException $e) {
            return response()->json([
                'valid' => false,
                'reason' => $e->getReason(),
            ], 401);
        }

        // Dispatch your job using $payload['event_id'] for idempotency.
        return response()->json(['ok' => true, 'event' => $payload['event'] ?? null]);
    }
}
```

## PSR-15 Middleware

```php
use StellarTags\WebhookVerify\Psr15WebhookMiddleware;

$middleware = new Psr15WebhookMiddleware(
    secret: (string) getenv('STELLAR_TAGS_WEBHOOK_SECRET'),
    responseFactory: $psr17ResponseFactory,
);
```

Verified payloads are attached to the request attribute `stellar_tags_webhook_payload`; invalid requests receive a `401 Unauthorized` JSON response `{ "valid": false, "reason": "..." }`.

## Legacy Header Opt-In

`X-Webhook-Signature` (body-only HMAC) is rejected by default. Opt in explicitly only during migration:

```php
$payload = WebhookVerifier::verify(
    rawBody: $rawBody,
    headers: $headers,
    secret: $secret,
    allowLegacy: true,
);
```

## Development & Verification

```bash
cd sdks/php-webhook-verify
composer install
composer test
composer analyse
```
