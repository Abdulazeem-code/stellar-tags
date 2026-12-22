# frozen_string_literal: true

require "spec_helper"
require "rack"

RSpec.describe StellarTags::Webhook::Middleware do
  let(:secret) { "whsec_test_secret_placeholder" }
  let(:raw_body) { '{"event":"payment.received","id":"evt_123"}' }
  let(:now) { Time.utc(2026, 12, 18, 12, 0, 0) }
  let(:timestamp) { "2026-12-18T12:00:00.000Z" }
  let(:signature) { OpenSSL::HMAC.hexdigest("SHA256", secret, "#{timestamp}.#{raw_body}") }

  def env_for(signature_value: signature, timestamp_value: timestamp)
    Rack::MockRequest.env_for(
      "/webhooks/stellar-tags",
      method: "POST",
      input: raw_body,
      "CONTENT_TYPE" => "application/json",
      "HTTP_STELLAR_SIGNATURE" => signature_value,
      "HTTP_STELLAR_TIMESTAMP" => timestamp_value
    )
  end

  it "attaches the verified payload and calls the app" do
    received = nil
    app = lambda do |env|
      received = env[described_class::ATTRIBUTE_KEY]
      [200, { "content-type" => "text/plain" }, ["ok"]]
    end
    middleware = described_class.new(app, secret: secret, now: now)

    status, _headers, body = middleware.call(env_for)

    expect(status).to eq(200)
    expect(body).to eq(["ok"])
    expect(received).to eq("event" => "payment.received", "id" => "evt_123")
  end

  it "rewinds rack.input so the downstream app can read the raw body" do
    read_body = nil
    app = lambda do |env|
      read_body = env["rack.input"].read
      [200, {}, ["ok"]]
    end
    middleware = described_class.new(app, secret: secret, now: now)

    middleware.call(env_for)

    expect(read_body).to eq(raw_body)
  end

  it "returns 401 with the failure reason and does not call the app" do
    called = false
    app = lambda do |_env|
      called = true
      [200, {}, ["ok"]]
    end
    middleware = described_class.new(app, secret: secret, now: now)

    status, headers, body = middleware.call(env_for(signature_value: "0" * 64))

    expect(status).to eq(401)
    expect(headers["content-type"]).to eq("application/json")
    expect(JSON.parse(body.first)).to eq("valid" => false, "reason" => "INVALID_SIGNATURE")
    expect(called).to be(false)
  end

  it "supports a custom rack environment key" do
    received = nil
    app = lambda do |env|
      received = env["custom.payload"]
      [200, {}, ["ok"]]
    end
    middleware = described_class.new(app, secret: secret, now: now, rack_env_key: "custom.payload")

    middleware.call(env_for)

    expect(received["id"]).to eq("evt_123")
  end
end
