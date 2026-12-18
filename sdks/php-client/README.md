# Stellar Tags PHP Client

Read-only PSR-18 PHP client (`stellar-tags/client`, PHP 8.1+) for resolving [Stellar Tags](https://stellar-tags.onrender.com), looking up primary tags by Stellar address, and reading payment request statuses.

- Works with **any PSR-18 HTTP client** and PSR-17 request factory (Guzzle is included as a dev default).
- **Read-only by design** — no signing keys or secrets required.
- Typed DTOs (`FederationRecord`, `LookupResult`, `PaymentRequest`) and typed exceptions (`NotFoundException`, `RateLimitedException`, `ServerException`, `ApiException`, `TransportException`).

## Requirements

- PHP 8.1 or later
- Composer 2

## Installation

```bash
composer require stellar-tags/client guzzlehttp/guzzle
```

Copy `.env.example` if you want to configure the testnet base URL via environment variables:

```bash
cp .env.example .env
```

## Usage (with Guzzle)

```php
<?php

declare(strict_types=1);

require __DIR__ . '/vendor/autoload.php';

use GuzzleHttp\Client;
use GuzzleHttp\Psr7\HttpFactory;
use StellarTags\Client\Exception\NotFoundException;
use StellarTags\Client\StellarTagsClient;

$client = new StellarTagsClient(
    httpClient: new Client(['timeout' => 15.0]),
    requestFactory: new HttpFactory(),
    baseUrl: getenv('STELLAR_TAGS_API_URL') ?: StellarTagsClient::DEFAULT_BASE_URL,
);

// 1. Resolve a Stellar Tag (SEP-0002)
try {
    $record = $client->resolveTag('alice*stellartags.xyz');
    echo "{$record->stellarAddress} -> {$record->accountId}\n";
} catch (NotFoundException) {
    echo "Tag not found\n";
}

// 2. Look up the primary tag for a Stellar address
$lookup = $client->lookupAddress('GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7');
echo "Primary tag: {$lookup->username}\n";

// 3. Check a payment request's status
$paymentRequest = $client->getPaymentRequest('2c80a413-18d7-5a51-990e-449b21996106');
echo "Status: {$paymentRequest->status} ({$paymentRequest->amount} {$paymentRequest->asset})\n";
```

## Development & Verification

```bash
cd sdks/php-client
composer install
composer test
composer analyse
```
