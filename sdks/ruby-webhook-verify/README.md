# stellar_tags_webhook

Ruby gem for verifying [Stellar Tags](https://stellar-tags.onrender.com) webhook signatures in Rails, Sinatra, and any Rack app.

- Verifies the timestamp-bound `Stellar-Signature` (`HMAC-SHA256(secret, Stellar-Timestamp + "." + rawBody)`) in constant time with `OpenSSL.fixed_length_secure_compare`.
- Rejects timestamps older than 5 minutes (`TIMESTAMP_EXPIRED`) or more than 1 minute in the future (`TIMESTAMP_TOO_FAR_IN_FUTURE`).
- Matches headers case-insensitively, accepts `X-Webhook-Timestamp` as a fallback, and supports Rack env hashes.
- Rejects the body-only legacy `X-Webhook-Signature` unless `allow_legacy: true` is passed.
- Includes `StellarTags::Webhook::Middleware` for Rack apps.

## Requirements

- Ruby 2.7 or later
- Rack 2.2 or later

## Installation

Add the gem to your Gemfile:

```ruby
gem "stellar_tags_webhook"
```

Or install it from source in this repository:

```sh
cd sdks/ruby-webhook-verify
bundle install
bundle exec rspec
bundle exec rubocop
```

Copy `.env.example` and set your testnet webhook secret (never commit real secrets):

```sh
cp .env.example .env
```

## Rails controller example

Always verify the **raw request bytes** (`request.raw_post`) and never re-serialised JSON. Pass `request.env` so the Rack header keys are matched, or build a plain header hash.

```ruby
class StellarTagsWebhooksController < ApplicationController
  skip_before_action :verify_authenticity_token

  def create
    payload = StellarTags::Webhook.verify(
      raw_body: request.raw_post,
      headers: request.env,
      secret: ENV.fetch("STELLAR_TAGS_WEBHOOK_SECRET")
    )

    # Use payload["event_id"] for idempotency before running your job.
    head :ok
  rescue StellarTags::Webhook::Error => e
    render json: { valid: false, reason: e.reason }, status: :unauthorized
  end
end
```

## Rack middleware

```ruby
require "stellar_tags_webhook"

use StellarTags::Webhook::Middleware, secret: ENV.fetch("STELLAR_TAGS_WEBHOOK_SECRET")
```

Verified payloads are attached to the Rack env under `stellar_tags.webhook_payload`. Invalid requests receive `401 Unauthorized` with `{ "valid": false, "reason": "..." }` and the downstream app is not called. The middleware rewinds `rack.input` so the app can still read the raw body.

## API and errors

`StellarTags::Webhook.verify(raw_body:, headers:, secret:, tolerance_seconds: 300, now: Time.now, allow_legacy: false)` returns the parsed JSON object as a Hash.

On failure it raises `StellarTags::Webhook::Error`. `error.reason` is one of `MISSING_HEADER`, `INVALID_SIGNATURE`, `TIMESTAMP_EXPIRED`, `TIMESTAMP_TOO_FAR_IN_FUTURE`, or `INVALID_PAYLOAD`. A negative tolerance raises `ArgumentError`.

## Legacy header opt-in

`X-Webhook-Signature` (body-only HMAC) is rejected by default. Enable it only during migration:

```ruby
payload = StellarTags::Webhook.verify(
  raw_body: request.raw_post,
  headers: request.env,
  secret: ENV.fetch("STELLAR_TAGS_WEBHOOK_SECRET"),
  allow_legacy: true
)
```

If an `X-Webhook-Timestamp` header is present with a legacy signature, its freshness is still checked.
