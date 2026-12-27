namespace StellarTags.WebhookVerify
{
    /// <summary>
    /// Standard HTTP header names used by Stellar Tags webhooks.
    /// </summary>
    public static class WebhookHeaders
    {
        /// <summary>
        /// Hex-encoded HMAC-SHA256 of <c>timestamp + "." + rawBody</c>.
        /// </summary>
        public const string Signature = "Stellar-Signature";

        /// <summary>
        /// ISO 8601 UTC dispatch timestamp bound into <see cref="Signature"/>.
        /// </summary>
        public const string Timestamp = "Stellar-Timestamp";

        /// <summary>
        /// Legacy hex-encoded HMAC-SHA256 of <c>rawBody</c> only.
        /// Accepted only when legacy verification is explicitly enabled.
        /// </summary>
        public const string LegacySignature = "X-Webhook-Signature";

        /// <summary>
        /// Backward-compatible alias for <see cref="LegacySignature"/>.
        /// </summary>
        public const string LegacySignatureAlias = "X-Stellar-Tags-Signature";

        /// <summary>
        /// Legacy alias for <see cref="Timestamp"/>.
        /// </summary>
        public const string LegacyTimestamp = "X-Webhook-Timestamp";
    }
}
