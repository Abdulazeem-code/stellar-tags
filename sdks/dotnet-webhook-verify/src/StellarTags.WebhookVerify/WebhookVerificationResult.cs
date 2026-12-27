using System;

namespace StellarTags.WebhookVerify
{
    /// <summary>
    /// Represents the outcome of a Stellar Tags webhook verification check.
    /// </summary>
    public sealed class WebhookVerificationResult
    {
        private WebhookVerificationResult(
            bool isValid,
            string? errorCode,
            string? errorMessage,
            bool usedLegacySignature,
            DateTimeOffset? timestamp)
        {
            IsValid = isValid;
            ErrorCode = errorCode;
            ErrorMessage = errorMessage;
            UsedLegacySignature = usedLegacySignature;
            Timestamp = timestamp;
        }

        /// <summary>
        /// Gets a value indicating whether verification succeeded.
        /// </summary>
        public bool IsValid { get; }

        /// <summary>
        /// Gets the canonical error code when <see cref="IsValid"/> is <see langword="false"/>;
        /// otherwise <see langword="null"/>.
        /// </summary>
        public string? ErrorCode { get; }

        /// <summary>
        /// Gets a human-readable explanation when <see cref="IsValid"/> is <see langword="false"/>;
        /// otherwise <see langword="null"/>.
        /// </summary>
        public string? ErrorMessage { get; }

        /// <summary>
        /// Gets a value indicating whether verification succeeded via the opt-in legacy signature scheme.
        /// </summary>
        public bool UsedLegacySignature { get; }

        /// <summary>
        /// Gets the parsed UTC dispatch timestamp if a valid timestamp header was present.
        /// </summary>
        public DateTimeOffset? Timestamp { get; }

        /// <summary>
        /// Throws <see cref="WebhookVerificationException"/> if <see cref="IsValid"/> is <see langword="false"/>.
        /// </summary>
        public void ThrowIfInvalid()
        {
            if (!IsValid)
            {
                throw new WebhookVerificationException(
                    ErrorCode ?? WebhookVerificationErrorCode.InvalidSignature,
                    ErrorMessage ?? "Webhook verification failed.");
            }
        }

        internal static WebhookVerificationResult Success(bool usedLegacySignature, DateTimeOffset? timestamp)
            => new WebhookVerificationResult(true, null, null, usedLegacySignature, timestamp);

        internal static WebhookVerificationResult Failure(string errorCode, string errorMessage)
            => new WebhookVerificationResult(false, errorCode, errorMessage, false, null);
    }
}
