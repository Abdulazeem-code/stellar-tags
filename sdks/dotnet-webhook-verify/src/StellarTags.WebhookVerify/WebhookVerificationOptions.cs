using System;

namespace StellarTags.WebhookVerify
{
    /// <summary>
    /// Configuration options for <see cref="WebhookVerifier.Verify(byte[], string?, string?, string, WebhookVerificationOptions?, string?)"/>.
    /// </summary>
    public sealed class WebhookVerificationOptions
    {
        /// <summary>
        /// Default maximum allowed age for a webhook timestamp (5 minutes).
        /// </summary>
        public static readonly TimeSpan DefaultTolerance = TimeSpan.FromMinutes(5);

        /// <summary>
        /// Maximum allowed future clock skew for a webhook timestamp (1 minute).
        /// </summary>
        public static readonly TimeSpan DefaultMaxFutureSkew = TimeSpan.FromMinutes(1);

        /// <summary>
        /// Gets or sets a value indicating whether body-only legacy signatures
        /// (<c>X-Webhook-Signature</c> / <c>X-Stellar-Tags-Signature</c>) are accepted
        /// when modern timestamp-bound headers are absent.
        /// Defaults to <see langword="false"/>.
        /// </summary>
        public bool AllowLegacy { get; set; }

        /// <summary>
        /// Gets or sets the maximum allowed past age of a webhook timestamp.
        /// Defaults to 5 minutes (<see cref="DefaultTolerance"/>). Must be non-negative.
        /// </summary>
        public TimeSpan Tolerance { get; set; } = DefaultTolerance;

        /// <summary>
        /// Gets or sets an optional clock provider returning the current UTC time.
        /// Intended for deterministic testing. Defaults to <see cref="DateTimeOffset.UtcNow"/> when <see langword="null"/>.
        /// </summary>
        public Func<DateTimeOffset>? UtcNowProvider { get; set; }
    }
}
