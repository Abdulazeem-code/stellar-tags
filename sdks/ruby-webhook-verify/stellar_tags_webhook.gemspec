# frozen_string_literal: true

require_relative "lib/stellar_tags/webhook/version"

Gem::Specification.new do |spec|
  spec.name = "stellar_tags_webhook"
  spec.version = StellarTags::Webhook::VERSION
  spec.authors = ["Stellar Tags"]
  spec.email = ["dev@stellar-tags.example"]
  spec.summary = "Verify Stellar Tags webhook signatures and run a Rack middleware"
  spec.description = "HMAC-SHA256 webhook verification with timestamp checks and a Rack middleware."
  spec.homepage = "https://github.com/Abdulazeem-code/stellar-tags"
  spec.license = "MIT"
  spec.required_ruby_version = ">= 2.7"

  spec.files = Dir["lib/**/*.rb", "README.md"]
  spec.require_paths = ["lib"]

  spec.metadata["rubygems_mfa_required"] = "true"

  spec.add_dependency "rack", ">= 2.2"
end
