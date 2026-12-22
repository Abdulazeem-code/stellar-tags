# frozen_string_literal: true

module StellarTags
  module Webhook
    # Raised when a webhook signature, timestamp, or payload is invalid.
    class Error < StandardError
      attr_reader :reason

      def initialize(reason, message = nil)
        @reason = reason
        super(message || reason.to_s)
      end
    end
  end
end
