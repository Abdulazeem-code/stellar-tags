using System;

namespace StellarTags.WebhookVerify
{
    /// <summary>
    /// Canonical verification failure error codes matching the Stellar Tags protocol references.
    /// </summary>
    public static class WebhookVerificationErrorCode
    {
        /// <summary>
        /// A required signature or timestamp header is missing.
        /// </summary>
        public const string MissingHeader = "MISSING_HEADER";

        /// <summary>
        /// The HMAC-SHA256 signature is malformed or does not match the expected digest.
        /// </summary>
        public const string InvalidSignature = "INVALID_SIGNATURE";

        /// <summary>
        /// The timestamp header is invalid or older than the allowed past tolerance (default 5 minutes).
        /// </summary>
        public const string TimestampExpired = "TIMESTAMP_EXPIRED";

        /// <summary>
        /// The timestamp header is more than 1 minute in the future.
        /// </summary>
        public const string TimestampTooFarInFuture = "TIMESTAMP_TOO_FAR_IN_FUTURE";
    }

    /// <summary>
    /// Exception thrown by <see cref="WebhookVerificationResult.ThrowIfInvalid"/> when verification fails.
    /// </summary>
    public sealed class WebhookVerificationException : Exception
    {
        /// <summary>
        /// Initializes a new instance of <see cref="WebhookVerificationException"/>.
        /// </summary>
        /// <param name="errorCode">Canonical error code from <see cref="WebhookVerificationErrorCode"/>.</param>
        /// <param name="message">Human-readable failure description.</param>
        public WebhookVerificationException(string errorCode, string message)
            : base(message)
        {
            ErrorCode = errorCode ?? throw new ArgumentNullException(nameof(errorCode));
        }

        /// <summary>
        /// Canonical verification failure code.
        /// </summary>
        public string ErrorCode { get; }
    }
}
