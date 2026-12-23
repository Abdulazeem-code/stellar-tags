using System;
using System.Collections.Generic;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace StellarTags.WebhookVerify
{
    /// <summary>
    /// Verifies Stellar Tags webhook HMAC-SHA256 signatures and timestamp freshness.
    /// </summary>
    public static class WebhookVerifier
    {
        private const int Sha256DigestLength = 32;
        private const int HexSignatureLength = Sha256DigestLength * 2;

        private static readonly string[] UtcZFormats =
        {
            "yyyy-MM-dd'T'HH:mm:ss'Z'",
            "yyyy-MM-dd'T'HH:mm:ss.f'Z'",
            "yyyy-MM-dd'T'HH:mm:ss.ff'Z'",
            "yyyy-MM-dd'T'HH:mm:ss.fff'Z'",
            "yyyy-MM-dd'T'HH:mm:ss.ffff'Z'",
            "yyyy-MM-dd'T'HH:mm:ss.fffff'Z'",
            "yyyy-MM-dd'T'HH:mm:ss.ffffff'Z'",
            "yyyy-MM-dd'T'HH:mm:ss.fffffff'Z'",
        };

        private static readonly string[] OffsetFormats =
        {
            "yyyy-MM-dd'T'HH:mm:sszzz",
            "yyyy-MM-dd'T'HH:mm:ss.fzzz",
            "yyyy-MM-dd'T'HH:mm:ss.ffzzz",
            "yyyy-MM-dd'T'HH:mm:ss.fffzzz",
            "yyyy-MM-dd'T'HH:mm:ss.ffffzzz",
            "yyyy-MM-dd'T'HH:mm:ss.fffffzzz",
            "yyyy-MM-dd'T'HH:mm:ss.ffffffzzz",
            "yyyy-MM-dd'T'HH:mm:ss.fffffffzzz",
        };

        /// <summary>
        /// Verifies a Stellar Tags webhook request using explicit header values.
        /// </summary>
        /// <param name="rawBody">The exact raw HTTP request body bytes received over the wire.</param>
        /// <param name="timestamp">The value of the <c>Stellar-Timestamp</c> (or <c>X-Webhook-Timestamp</c>) header.</param>
        /// <param name="signature">The value of the <c>Stellar-Signature</c> header.</param>
        /// <param name="secret">The webhook secret registered with Stellar Tags.</param>
        /// <param name="options">Optional verification settings (tolerance, clock provider, legacy opt-in).</param>
        /// <param name="legacySignature">
        /// Optional value of the legacy <c>X-Webhook-Signature</c> (or <c>X-Stellar-Tags-Signature</c>) header.
        /// Ignored unless <see cref="WebhookVerificationOptions.AllowLegacy"/> is <see langword="true"/> and
        /// <paramref name="signature"/> is absent.
        /// </param>
        /// <returns>A <see cref="WebhookVerificationResult"/> describing success or the canonical failure reason.</returns>
        /// <exception cref="ArgumentNullException"><paramref name="rawBody"/> is <see langword="null"/>.</exception>
        /// <exception cref="ArgumentException"><paramref name="secret"/> is <see langword="null"/> or empty.</exception>
        /// <exception cref="ArgumentOutOfRangeException"><see cref="WebhookVerificationOptions.Tolerance"/> is negative.</exception>
        public static WebhookVerificationResult Verify(
            byte[] rawBody,
            string? timestamp,
            string? signature,
            string secret,
            WebhookVerificationOptions? options = null,
            string? legacySignature = null)
        {
            if (rawBody is null)
            {
                throw new ArgumentNullException(nameof(rawBody));
            }

            if (string.IsNullOrEmpty(secret))
            {
                throw new ArgumentException("Webhook secret must not be null or empty.", nameof(secret));
            }

            var resolvedOptions = options ?? new WebhookVerificationOptions();
            if (resolvedOptions.Tolerance < TimeSpan.Zero)
            {
                throw new ArgumentOutOfRangeException(
                    nameof(options),
                    resolvedOptions.Tolerance,
                    "Tolerance must be a non-negative TimeSpan.");
            }

            DateTimeOffset now = (resolvedOptions.UtcNowProvider?.Invoke() ?? DateTimeOffset.UtcNow).ToUniversalTime();

            bool hasModernSignature = !string.IsNullOrEmpty(signature);
            bool hasTimestamp = !string.IsNullOrEmpty(timestamp);

            // Modern verification path. Never fall back to legacy verification if a modern signature header is present.
            if (hasModernSignature)
            {
                if (!hasTimestamp)
                {
                    return WebhookVerificationResult.Failure(
                        WebhookVerificationErrorCode.MissingHeader,
                        $"Missing required {WebhookHeaders.Timestamp} header.");
                }

                var timestampCheck = ValidateTimestamp(timestamp!, now, resolvedOptions.Tolerance, out DateTimeOffset parsedTimestamp);
                if (timestampCheck is not null)
                {
                    return timestampCheck;
                }

                byte[] signedMessage = BuildTimestampBoundMessage(timestamp!, rawBody);
                if (!VerifyHmacSha256(secret, signedMessage, signature!))
                {
                    return WebhookVerificationResult.Failure(
                        WebhookVerificationErrorCode.InvalidSignature,
                        "Invalid Stellar-Signature HMAC-SHA256 digest.");
                }

                return WebhookVerificationResult.Success(usedLegacySignature: false, timestamp: parsedTimestamp);
            }

            // Legacy verification path (explicit opt-in only).
            if (!resolvedOptions.AllowLegacy)
            {
                return WebhookVerificationResult.Failure(
                    WebhookVerificationErrorCode.MissingHeader,
                    $"Missing required {WebhookHeaders.Signature} or {WebhookHeaders.Timestamp} header.");
            }

            if (string.IsNullOrEmpty(legacySignature))
            {
                return WebhookVerificationResult.Failure(
                    WebhookVerificationErrorCode.MissingHeader,
                    $"Missing required {WebhookHeaders.LegacySignature} header.");
            }

            DateTimeOffset? legacyParsedTimestamp = null;
            if (hasTimestamp)
            {
                var timestampCheck = ValidateTimestamp(timestamp!, now, resolvedOptions.Tolerance, out DateTimeOffset parsed);
                if (timestampCheck is not null)
                {
                    return timestampCheck;
                }

                legacyParsedTimestamp = parsed;
            }

            if (!VerifyHmacSha256(secret, rawBody, legacySignature!))
            {
                return WebhookVerificationResult.Failure(
                    WebhookVerificationErrorCode.InvalidSignature,
                    "Invalid legacy X-Webhook-Signature HMAC-SHA256 digest.");
            }

            return WebhookVerificationResult.Success(usedLegacySignature: true, timestamp: legacyParsedTimestamp);
        }

        /// <summary>
        /// Verifies a Stellar Tags webhook request using a collection of HTTP headers (case-insensitive).
        /// </summary>
        /// <param name="rawBody">The exact raw HTTP request body bytes received over the wire.</param>
        /// <param name="headers">HTTP request headers (matched case-insensitively).</param>
        /// <param name="secret">The webhook secret registered with Stellar Tags.</param>
        /// <param name="options">Optional verification settings (tolerance, clock provider, legacy opt-in).</param>
        /// <returns>A <see cref="WebhookVerificationResult"/> describing success or the canonical failure reason.</returns>
        /// <exception cref="ArgumentNullException"><paramref name="rawBody"/> or <paramref name="headers"/> is <see langword="null"/>.</exception>
        /// <exception cref="ArgumentException"><paramref name="secret"/> is <see langword="null"/> or empty.</exception>
        /// <exception cref="ArgumentOutOfRangeException"><see cref="WebhookVerificationOptions.Tolerance"/> is negative.</exception>
        public static WebhookVerificationResult Verify(
            byte[] rawBody,
            IEnumerable<KeyValuePair<string, string>> headers,
            string secret,
            WebhookVerificationOptions? options = null)
        {
            if (rawBody is null)
            {
                throw new ArgumentNullException(nameof(rawBody));
            }

            if (headers is null)
            {
                throw new ArgumentNullException(nameof(headers));
            }

            string? signature = null;
            string? timestamp = null;
            string? legacyTimestamp = null;
            string? legacySignature = null;
            string? legacySignatureAlias = null;

            foreach (var header in headers)
            {
                if (string.IsNullOrEmpty(header.Key) || string.IsNullOrEmpty(header.Value))
                {
                    continue;
                }

                if (signature is null && string.Equals(header.Key, WebhookHeaders.Signature, StringComparison.OrdinalIgnoreCase))
                {
                    signature = header.Value;
                }
                else if (timestamp is null && string.Equals(header.Key, WebhookHeaders.Timestamp, StringComparison.OrdinalIgnoreCase))
                {
                    timestamp = header.Value;
                }
                else if (legacyTimestamp is null && string.Equals(header.Key, WebhookHeaders.LegacyTimestamp, StringComparison.OrdinalIgnoreCase))
                {
                    legacyTimestamp = header.Value;
                }
                else if (legacySignature is null && string.Equals(header.Key, WebhookHeaders.LegacySignature, StringComparison.OrdinalIgnoreCase))
                {
                    legacySignature = header.Value;
                }
                else if (legacySignatureAlias is null && string.Equals(header.Key, WebhookHeaders.LegacySignatureAlias, StringComparison.OrdinalIgnoreCase))
                {
                    legacySignatureAlias = header.Value;
                }
            }

            return Verify(
                rawBody: rawBody,
                timestamp: timestamp ?? legacyTimestamp,
                signature: signature,
                secret: secret,
                options: options,
                legacySignature: legacySignature ?? legacySignatureAlias);
        }

        private static WebhookVerificationResult? ValidateTimestamp(
            string rawTimestamp,
            DateTimeOffset nowUtc,
            TimeSpan tolerance,
            out DateTimeOffset parsedUtc)
        {
            if (!TryParseIso8601Utc(rawTimestamp, out parsedUtc))
            {
                return WebhookVerificationResult.Failure(
                    WebhookVerificationErrorCode.TimestampExpired,
                    "Invalid ISO 8601 UTC timestamp format.");
            }

            TimeSpan age = nowUtc - parsedUtc;
            if (age > tolerance)
            {
                return WebhookVerificationResult.Failure(
                    WebhookVerificationErrorCode.TimestampExpired,
                    "Webhook timestamp is older than the allowed tolerance.");
            }

            if (parsedUtc - nowUtc > WebhookVerificationOptions.DefaultMaxFutureSkew)
            {
                return WebhookVerificationResult.Failure(
                    WebhookVerificationErrorCode.TimestampTooFarInFuture,
                    "Webhook timestamp is too far in the future.");
            }

            return null;
        }

        private static bool TryParseIso8601Utc(string rawTimestamp, out DateTimeOffset parsedUtc)
        {
            parsedUtc = default;

            if (string.IsNullOrEmpty(rawTimestamp))
            {
                return false;
            }

            char lastChar = rawTimestamp[rawTimestamp.Length - 1];
            if (lastChar == 'Z' || lastChar == 'z')
            {
                string normalized = lastChar == 'z'
                    ? rawTimestamp.Substring(0, rawTimestamp.Length - 1) + "Z"
                    : rawTimestamp;

                return DateTimeOffset.TryParseExact(
                    normalized,
                    UtcZFormats,
                    CultureInfo.InvariantCulture,
                    DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal,
                    out parsedUtc);
            }

            return DateTimeOffset.TryParseExact(
                rawTimestamp,
                OffsetFormats,
                CultureInfo.InvariantCulture,
                DateTimeStyles.AdjustToUniversal,
                out parsedUtc);
        }

        private static byte[] BuildTimestampBoundMessage(string timestamp, byte[] rawBody)
        {
            byte[] timestampBytes = Encoding.UTF8.GetBytes(timestamp);
            byte[] message = new byte[timestampBytes.Length + 1 + rawBody.Length];
            Buffer.BlockCopy(timestampBytes, 0, message, 0, timestampBytes.Length);
            message[timestampBytes.Length] = (byte)'.';
            if (rawBody.Length > 0)
            {
                Buffer.BlockCopy(rawBody, 0, message, timestampBytes.Length + 1, rawBody.Length);
            }

            return message;
        }

        private static bool VerifyHmacSha256(string secret, byte[] message, string receivedHexSignature)
        {
            if (!TryDecodeHexSha256(receivedHexSignature, out byte[] receivedBytes))
            {
                return false;
            }

            byte[] keyBytes = Encoding.UTF8.GetBytes(secret);
            byte[] expectedBytes = ComputeHmacSha256(keyBytes, message);
            return ConstantTime.FixedTimeEquals(expectedBytes, receivedBytes);
        }

        private static byte[] ComputeHmacSha256(byte[] key, byte[] message)
        {
#if NET8_0_OR_GREATER
            return HMACSHA256.HashData(key, message);
#else
            using (var hmac = new HMACSHA256(key))
            {
                return hmac.ComputeHash(message);
            }
#endif
        }

        private static bool TryDecodeHexSha256(string hex, out byte[] bytes)
        {
            bytes = Array.Empty<byte>();
            if (hex is null || hex.Length != HexSignatureLength)
            {
                return false;
            }

            byte[] result = new byte[Sha256DigestLength];
            for (int i = 0; i < Sha256DigestLength; i++)
            {
                int high = ParseHexNibble(hex[i * 2]);
                int low = ParseHexNibble(hex[(i * 2) + 1]);
                if (high < 0 || low < 0)
                {
                    return false;
                }

                result[i] = (byte)((high << 4) | low);
            }

            bytes = result;
            return true;
        }

        private static int ParseHexNibble(char c)
        {
            if (c >= '0' && c <= '9')
            {
                return c - '0';
            }

            if (c >= 'a' && c <= 'f')
            {
                return c - 'a' + 10;
            }

            if (c >= 'A' && c <= 'F')
            {
                return c - 'A' + 10;
            }

            return -1;
        }
    }
}
