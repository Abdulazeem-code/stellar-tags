# frozen_string_literal: true

require "json"
require "openssl"
require "time"

require_relative "webhook/error"
require_relative "webhook/version"

module StellarTags
  # Verifies Stellar Tags webhook signatures over the exact raw request body.
  module Webhook
    DEFAULT_TOLERANCE_SECONDS = 300
    FUTURE_SKEW_SECONDS = 60

    REASON_MISSING_HEADER = "MISSING_HEADER"
    REASON_INVALID_SIGNATURE = "INVALID_SIGNATURE"
    REASON_TIMESTAMP_EXPIRED = "TIMESTAMP_EXPIRED"
    REASON_TIMESTAMP_TOO_FAR_IN_FUTURE = "TIMESTAMP_TOO_FAR_IN_FUTURE"
    REASON_INVALID_PAYLOAD = "INVALID_PAYLOAD"

    SIGNATURE_PATTERN = /\A[a-f0-9]{64}\z/i.freeze
    TIMEZONE_SUFFIX_PATTERN = /(?:[zZ]|[+-]\d{2}:?\d{2})\z/.freeze
    private_constant :SIGNATURE_PATTERN, :TIMEZONE_SUFFIX_PATTERN

    class << self
      # Verify a raw webhook body and return its parsed JSON object payload.
      #
      # The timestamp-bound signature uses the exact timestamp header and body
      # bytes. The body-only legacy X-Webhook-Signature header is accepted only
      # when allow_legacy is true.
      def verify(
        raw_body:,
        headers:,
        secret:,
        tolerance_seconds: DEFAULT_TOLERANCE_SECONDS,
        now: Time.now,
        allow_legacy: false
      )
        raise ArgumentError, "tolerance_seconds must be non-negative" if tolerance_seconds.negative?

        body = normalize_raw_body(raw_body)
        current_time = normalize_now(now)
        header_map = normalize_headers(headers)

        signature = header_value(header_map, "stellar-signature")
        timestamp = header_value(header_map, "stellar-timestamp") ||
                    header_value(header_map, "x-webhook-timestamp")

        if signature && timestamp
          verify_freshness(timestamp, current_time, tolerance_seconds)
          verify_signature(secret, "#{timestamp}.#{body}".b, signature)
        else
          verify_legacy(
            secret: secret,
            header_map: header_map,
            timestamp: timestamp,
            body: body,
            current_time: current_time,
            tolerance_seconds: tolerance_seconds,
            allow_legacy: allow_legacy
          )
        end

        decode_payload(body)
      end

      # Look up a header value by lowercase name (case-insensitive over plain
      # header hashes and Rack env hashes).
      def header_value(headers, lowercase_name)
        normalize_headers(headers)[lowercase_name.to_s.downcase]
      end

      private

      def normalize_raw_body(raw_body)
        raise ArgumentError, "raw_body must be a String" unless raw_body.is_a?(String)

        raw_body.b
      end

      def normalize_now(now)
        return Time.now if now.nil?
        raise ArgumentError, "now must be a Time" unless now.is_a?(Time)

        now
      end

      def normalize_headers(headers)
        normalized = {}
        headers.each do |key, value|
          next if key.nil?

          name = header_name(key)
          selected = value.is_a?(Array) ? value.first : value
          next if selected.nil?

          text = selected.to_s
          normalized[name] = text unless text.empty?
        end
        normalized
      end

      def header_name(key)
        name = key.to_s
        name = name.delete_prefix("HTTP_").split("_").map(&:capitalize).join("-") if name.start_with?("HTTP_")
        name.downcase
      end

      def verify_legacy(
        secret:, header_map:, timestamp:, body:, current_time:, tolerance_seconds:, allow_legacy:
      )
        raise Error, REASON_MISSING_HEADER unless allow_legacy

        legacy_signature = header_value(header_map, "x-webhook-signature")
        raise Error, REASON_MISSING_HEADER unless legacy_signature

        verify_freshness(timestamp, current_time, tolerance_seconds) if timestamp
        verify_signature(secret, body, legacy_signature)
      end

      def verify_freshness(timestamp_header, now, tolerance_seconds)
        timestamp = parse_timestamp(timestamp_header)
        age_seconds = now - timestamp

        raise Error, REASON_TIMESTAMP_EXPIRED if age_seconds > tolerance_seconds
        raise Error, REASON_TIMESTAMP_TOO_FAR_IN_FUTURE if age_seconds < -FUTURE_SKEW_SECONDS
      end

      def parse_timestamp(value)
        unless value.is_a?(String) && TIMEZONE_SUFFIX_PATTERN.match?(value)
          raise Error, REASON_TIMESTAMP_EXPIRED
        end

        Time.iso8601(value)
      rescue ArgumentError
        raise Error, REASON_TIMESTAMP_EXPIRED
      end

      def verify_signature(secret, message, signature)
        raise Error, REASON_INVALID_SIGNATURE unless SIGNATURE_PATTERN.match?(signature)

        expected = OpenSSL::HMAC.hexdigest(OpenSSL::Digest.new("SHA256"), secret.to_s, message)
        return if OpenSSL.fixed_length_secure_compare(expected, signature.downcase)

        raise Error, REASON_INVALID_SIGNATURE
      end

      def decode_payload(body)
        text = body.dup.force_encoding(Encoding::UTF_8)
        raise Error, REASON_INVALID_PAYLOAD unless text.valid_encoding?

        payload = JSON.parse(text)
        raise Error, REASON_INVALID_PAYLOAD unless payload.is_a?(Hash)

        payload
      rescue JSON::ParserError
        raise Error, REASON_INVALID_PAYLOAD
      end
    end
  end
end
