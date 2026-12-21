# frozen_string_literal: true

require "json"
require "rack"

require_relative "../webhook"

module StellarTags
  module Webhook
    # Rack middleware that verifies Stellar Tags webhook requests before calling the app.
    class Middleware
      ATTRIBUTE_KEY = "stellar_tags.webhook_payload"

      def initialize(
        app,
        secret:,
        tolerance_seconds: Webhook::DEFAULT_TOLERANCE_SECONDS,
        allow_legacy: false,
        rack_env_key: ATTRIBUTE_KEY,
        now: nil
      )
        @app = app
        @secret = secret
        @tolerance_seconds = tolerance_seconds
        @allow_legacy = allow_legacy
        @rack_env_key = rack_env_key
        @now = now
      end

      def call(env)
        payload = Webhook.verify(
          raw_body: read_raw_body(env),
          headers: env,
          secret: @secret,
          tolerance_seconds: @tolerance_seconds,
          now: @now || Time.now,
          allow_legacy: @allow_legacy
        )
        env[@rack_env_key] = payload
        @app.call(env)
      rescue Webhook::Error => e
        [
          401,
          { "content-type" => "application/json" },
          [JSON.generate({ valid: false, reason: e.reason })]
        ]
      end

      private

      def read_raw_body(env)
        input = env["rack.input"]
        return "" unless input

        body = input.read
        input.rewind if input.respond_to?(:rewind)
        body.to_s
      end
    end
  end
end
