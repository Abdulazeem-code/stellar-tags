# frozen_string_literal: true

require "spec_helper"

RSpec.describe StellarTags::Webhook do
  subject(:webhook) { described_class }

  let(:secret) { "whsec_test_secret_placeholder" }
  let(:raw_body) { '{"event":"payment_request.paid","event_id":"req-1-paid"}' }
  let(:now) { Time.utc(2026, 12, 18, 12, 0, 0) }
  let(:timestamp) { "2026-12-18T12:00:00.000Z" }

  def sign(message, key: secret)
    OpenSSL::HMAC.hexdigest("SHA256", key, message)
  end

  def headers_for(body: raw_body, timestamp_value: timestamp, key: secret)
    {
      "Stellar-Timestamp" => timestamp_value,
      "Stellar-Signature" => sign("#{timestamp_value}.#{body}", key: key)
    }
  end

  describe ".verify" do
    it "accepts a valid timestamp-bound signature over the exact body" do
      payload = webhook.verify(raw_body: raw_body, headers: headers_for, secret: secret, now: now)

      expect(payload).to eq(
        "event" => "payment_request.paid",
        "event_id" => "req-1-paid"
      )
    end

    it "matches headers case-insensitively and accepts X-Webhook-Timestamp" do
      headers = {
        "stellar-signature" => sign("#{timestamp}.#{raw_body}").upcase,
        "X-Webhook-Timestamp" => timestamp
      }

      payload = webhook.verify(raw_body: raw_body, headers: headers, secret: secret, now: now)

      expect(payload["event"]).to eq("payment_request.paid")
    end

    it "accepts Rack env style header keys" do
      env = {
        "HTTP_STELLAR_SIGNATURE" => sign("#{timestamp}.#{raw_body}"),
        "HTTP_STELLAR_TIMESTAMP" => timestamp
      }

      payload = webhook.verify(raw_body: raw_body, headers: env, secret: secret, now: now)

      expect(payload["event_id"]).to eq("req-1-paid")
    end

    it "rejects a wrong secret with INVALID_SIGNATURE" do
      headers = headers_for(key: "wrong-secret")

      expect { webhook.verify(raw_body: raw_body, headers: headers, secret: secret, now: now) }
        .to raise_error(StellarTags::Webhook::Error) { |error|
          expect(error.reason).to eq("INVALID_SIGNATURE")
        }
    end

    it "rejects a modified body with INVALID_SIGNATURE" do
      headers = headers_for
      tampered = '{"event":"payment_request.paid","event_id":"req-1-paid","data":{"amount_paid":"99"}}'

      expect { webhook.verify(raw_body: tampered, headers: headers, secret: secret, now: now) }
        .to raise_error(StellarTags::Webhook::Error) { |error|
          expect(error.reason).to eq("INVALID_SIGNATURE")
        }
    end

    it "rejects missing headers with MISSING_HEADER" do
      expect { webhook.verify(raw_body: raw_body, headers: {}, secret: secret, now: now) }
        .to raise_error(StellarTags::Webhook::Error) { |error|
          expect(error.reason).to eq("MISSING_HEADER")
        }
    end

    it "rejects a signature without a timestamp and a timestamp without a signature" do
      signature_only = { "Stellar-Signature" => sign("#{timestamp}.#{raw_body}") }
      timestamp_only = { "Stellar-Timestamp" => timestamp }

      expect { webhook.verify(raw_body: raw_body, headers: signature_only, secret: secret, now: now) }
        .to raise_error(StellarTags::Webhook::Error) { |error|
          expect(error.reason).to eq("MISSING_HEADER")
        }
      expect { webhook.verify(raw_body: raw_body, headers: timestamp_only, secret: secret, now: now) }
        .to raise_error(StellarTags::Webhook::Error) { |error|
          expect(error.reason).to eq("MISSING_HEADER")
        }
    end

    it "rejects an expired timestamp with TIMESTAMP_EXPIRED" do
      headers = headers_for

      expect { webhook.verify(raw_body: raw_body, headers: headers, secret: secret, now: now + 301) }
        .to raise_error(StellarTags::Webhook::Error) { |error|
          expect(error.reason).to eq("TIMESTAMP_EXPIRED")
        }
    end

    it "accepts a timestamp inside the 5 minute tolerance" do
      headers = headers_for

      payload = webhook.verify(raw_body: raw_body, headers: headers, secret: secret, now: now + 300)

      expect(payload["event"]).to eq("payment_request.paid")
    end

    it "rejects a timestamp too far in the future with TIMESTAMP_TOO_FAR_IN_FUTURE" do
      headers = headers_for

      expect { webhook.verify(raw_body: raw_body, headers: headers, secret: secret, now: now - 61) }
        .to raise_error(StellarTags::Webhook::Error) { |error|
          expect(error.reason).to eq("TIMESTAMP_TOO_FAR_IN_FUTURE")
        }
    end

    it "rejects the legacy header unless opted in" do
      legacy_headers = { "X-Webhook-Signature" => sign(raw_body) }

      expect { webhook.verify(raw_body: raw_body, headers: legacy_headers, secret: secret, now: now) }
        .to raise_error(StellarTags::Webhook::Error) { |error|
          expect(error.reason).to eq("MISSING_HEADER")
        }
    end

    it "accepts the legacy header when allow_legacy is true" do
      legacy_headers = {
        "x-webhook-signature" => sign(raw_body),
        "X-Webhook-Timestamp" => timestamp
      }

      payload = webhook.verify(
        raw_body: raw_body,
        headers: legacy_headers,
        secret: secret,
        now: now,
        allow_legacy: true
      )

      expect(payload["event"]).to eq("payment_request.paid")
    end

    it "checks legacy timestamps when present" do
      legacy_headers = {
        "X-Webhook-Signature" => sign(raw_body),
        "X-Webhook-Timestamp" => timestamp
      }

      expect do
        webhook.verify(
          raw_body: raw_body,
          headers: legacy_headers,
          secret: secret,
          now: now + 301,
          allow_legacy: true
        )
      end.to raise_error(StellarTags::Webhook::Error) { |error|
        expect(error.reason).to eq("TIMESTAMP_EXPIRED")
      }
    end

    it "rejects a malformed signature with INVALID_SIGNATURE" do
      headers = { "Stellar-Timestamp" => timestamp, "Stellar-Signature" => "not-hex" }

      expect { webhook.verify(raw_body: raw_body, headers: headers, secret: secret, now: now) }
        .to raise_error(StellarTags::Webhook::Error) { |error|
          expect(error.reason).to eq("INVALID_SIGNATURE")
        }
    end

    it "rejects malformed and non-object payloads with INVALID_PAYLOAD" do
      body = '["not-an-object"]'
      headers = headers_for(body: body)

      expect { webhook.verify(raw_body: body, headers: headers, secret: secret, now: now) }
        .to raise_error(StellarTags::Webhook::Error) { |error|
          expect(error.reason).to eq("INVALID_PAYLOAD")
        }

      broken = "{not json"
      broken_headers = headers_for(body: broken)
      expect { webhook.verify(raw_body: broken, headers: broken_headers, secret: secret, now: now) }
        .to raise_error(StellarTags::Webhook::Error) { |error|
          expect(error.reason).to eq("INVALID_PAYLOAD")
        }
    end

    it "raises ArgumentError for negative tolerance" do
      expect do
        webhook.verify(
          raw_body: raw_body,
          headers: headers_for,
          secret: secret,
          now: now,
          tolerance_seconds: -1
        )
      end.to raise_error(ArgumentError)
    end
  end
end
