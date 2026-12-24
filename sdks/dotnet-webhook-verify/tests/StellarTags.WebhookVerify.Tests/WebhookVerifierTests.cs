using System;
using System.Collections.Generic;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Xunit;

namespace StellarTags.WebhookVerify.Tests
{
    public sealed class WebhookVerifierTests
    {
        // Standard reference vector shared with packages/webhook-verify and sdks/python-webhook-verify.
        private const string Secret = "local-test-secret";
        private static readonly DateTimeOffset FixedNow = new DateTimeOffset(2026, 11, 21, 10, 0, 0, TimeSpan.Zero);
        private static readonly string ReferenceTimestamp = "2026-11-21T10:00:00.000Z";
        private static readonly byte[] ReferenceBody = Encoding.UTF8.GetBytes("{\"event\":\"payment.received\",\"id\":\"evt_123\"}");
        private const string ReferenceModernSignature = "473e5e5c2f79eff477ff7d728a063c745362738b67d88720b0eb085d62fb1268";
        private const string ReferenceLegacySignature = "0517b08275f94a1eb21f6348befc5924051781cd9ab5deadd4a449b7a5f40ac4";

        private static WebhookVerificationOptions FixedClockOptions(bool allowLegacy = false, TimeSpan? tolerance = null)
        {
            return new WebhookVerificationOptions
            {
                AllowLegacy = allowLegacy,
                Tolerance = tolerance ?? WebhookVerificationOptions.DefaultTolerance,
                UtcNowProvider = () => FixedNow,
            };
        }

        private static string ComputeHmacHex(string secret, byte[] message)
        {
            byte[] hash = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), message);
            return Convert.ToHexString(hash).ToLowerInvariant();
        }

        private static string ComputeModernSignature(byte[] rawBody, string timestamp, string secret = Secret)
        {
            byte[] prefix = Encoding.UTF8.GetBytes(timestamp + ".");
            byte[] message = new byte[prefix.Length + rawBody.Length];
            Buffer.BlockCopy(prefix, 0, message, 0, prefix.Length);
            Buffer.BlockCopy(rawBody, 0, message, prefix.Length, rawBody.Length);
            return ComputeHmacHex(secret, message);
        }

        private static string ComputeLegacySignature(byte[] rawBody, string secret = Secret)
        {
            return ComputeHmacHex(secret, rawBody);
        }

        private static Dictionary<string, string> SignedHeaders(
            byte[]? rawBody = null,
            string? timestamp = null,
            string secret = Secret)
        {
            byte[] body = rawBody ?? ReferenceBody;
            string ts = timestamp ?? ReferenceTimestamp;
            return new Dictionary<string, string>
            {
                [WebhookHeaders.Timestamp] = ts,
                [WebhookHeaders.Signature] = ComputeModernSignature(body, ts, secret),
            };
        }

        [Fact]
        public void Verify_ValidModernSignature_Succeeds()
        {
            string signature = ComputeModernSignature(ReferenceBody, ReferenceTimestamp);
            Assert.Equal(ReferenceModernSignature, signature);

            WebhookVerificationResult result = WebhookVerifier.Verify(
                rawBody: ReferenceBody,
                timestamp: ReferenceTimestamp,
                signature: ReferenceModernSignature,
                secret: Secret,
                options: FixedClockOptions());

            Assert.True(result.IsValid);
            Assert.Null(result.ErrorCode);
            Assert.Null(result.ErrorMessage);
            Assert.False(result.UsedLegacySignature);
            Assert.Equal(FixedNow, result.Timestamp);
            result.ThrowIfInvalid();
        }

        [Fact]
        public void Verify_ValidModernSignatureUppercaseHex_Succeeds()
        {
            string uppercaseSig = ComputeModernSignature(ReferenceBody, ReferenceTimestamp).ToUpperInvariant();

            WebhookVerificationResult result = WebhookVerifier.Verify(
                ReferenceBody,
                ReferenceTimestamp,
                uppercaseSig,
                Secret,
                FixedClockOptions());

            Assert.True(result.IsValid);
            Assert.False(result.UsedLegacySignature);
        }

        [Fact]
        public void Verify_ValidModernSignatureWithHeaderDictionaryCaseInsensitive_Succeeds()
        {
            string signature = ComputeModernSignature(ReferenceBody, ReferenceTimestamp);
            var headers = new Dictionary<string, string>
            {
                ["stellar-timestamp"] = ReferenceTimestamp,
                ["STELLAR-SIGNATURE"] = signature,
            };

            WebhookVerificationResult result = WebhookVerifier.Verify(
                ReferenceBody,
                headers,
                Secret,
                FixedClockOptions());

            Assert.True(result.IsValid);
            Assert.False(result.UsedLegacySignature);
        }

        [Fact]
        public void Verify_InvalidModernSignature_ReturnsInvalidSignature()
        {
            string validSig = ComputeModernSignature(ReferenceBody, ReferenceTimestamp);
            string tamperedSig = (validSig[0] == 'a' ? "b" : "a") + validSig.Substring(1);

            WebhookVerificationResult result = WebhookVerifier.Verify(
                ReferenceBody,
                ReferenceTimestamp,
                tamperedSig,
                Secret,
                FixedClockOptions());

            Assert.False(result.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.InvalidSignature, result.ErrorCode);

            var ex = Assert.Throws<WebhookVerificationException>(() => result.ThrowIfInvalid());
            Assert.Equal(WebhookVerificationErrorCode.InvalidSignature, ex.ErrorCode);
        }

        [Fact]
        public void Verify_WrongWebhookSecret_ReturnsInvalidSignature()
        {
            var headers = SignedHeaders(secret: "wrong");

            WebhookVerificationResult result = WebhookVerifier.Verify(
                ReferenceBody,
                headers,
                Secret,
                FixedClockOptions());

            Assert.False(result.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.InvalidSignature, result.ErrorCode);
        }

        [Fact]
        public void Verify_ModifiedRequestBody_ReturnsInvalidSignature()
        {
            var headers = SignedHeaders();
            byte[] modifiedBody = Encoding.UTF8.GetBytes("{\"event\":\"changed\"}");

            WebhookVerificationResult result = WebhookVerifier.Verify(
                modifiedBody,
                headers,
                Secret,
                FixedClockOptions());

            Assert.False(result.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.InvalidSignature, result.ErrorCode);
        }

        [Fact]
        public void Verify_ExpiredTimestamp_ReturnsTimestampExpired()
        {
            string expiredTs = FixedNow.AddSeconds(-301).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
            var headers = SignedHeaders(timestamp: expiredTs);

            WebhookVerificationResult result = WebhookVerifier.Verify(
                ReferenceBody,
                headers,
                Secret,
                FixedClockOptions());

            Assert.False(result.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.TimestampExpired, result.ErrorCode);
        }

        [Fact]
        public void Verify_TimestampTooFarInFuture_ReturnsTimestampTooFarInFuture()
        {
            string futureTs = FixedNow.AddSeconds(61).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
            var headers = SignedHeaders(timestamp: futureTs);

            WebhookVerificationResult result = WebhookVerifier.Verify(
                ReferenceBody,
                headers,
                Secret,
                FixedClockOptions());

            Assert.False(result.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.TimestampTooFarInFuture, result.ErrorCode);
        }

        [Fact]
        public void Verify_TimestampBoundaryConditions_EnforceExactLimits()
        {
            // Exactly 5 minutes old -> valid
            string exactPastLimit = FixedNow.AddMinutes(-5).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
            Assert.True(WebhookVerifier.Verify(ReferenceBody, SignedHeaders(timestamp: exactPastLimit), Secret, FixedClockOptions()).IsValid);

            // 5 minutes + 1 millisecond old -> expired
            string justOverPastLimit = FixedNow.AddMinutes(-5).AddMilliseconds(-1).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
            WebhookVerificationResult expiredResult = WebhookVerifier.Verify(ReferenceBody, SignedHeaders(timestamp: justOverPastLimit), Secret, FixedClockOptions());
            Assert.False(expiredResult.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.TimestampExpired, expiredResult.ErrorCode);

            // Exactly 1 minute in future -> valid
            string exactFutureLimit = FixedNow.AddMinutes(1).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
            Assert.True(WebhookVerifier.Verify(ReferenceBody, SignedHeaders(timestamp: exactFutureLimit), Secret, FixedClockOptions()).IsValid);

            // 1 minute + 1 millisecond in future -> too far in future
            string justOverFutureLimit = FixedNow.AddMinutes(1).AddMilliseconds(1).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
            WebhookVerificationResult futureResult = WebhookVerifier.Verify(ReferenceBody, SignedHeaders(timestamp: justOverFutureLimit), Secret, FixedClockOptions());
            Assert.False(futureResult.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.TimestampTooFarInFuture, futureResult.ErrorCode);
        }

        [Theory]
        [InlineData("2026-11-21T10:00:00Z")]
        [InlineData("2026-11-21T10:00:00z")]
        [InlineData("2026-11-21T10:00:00+00:00")]
        [InlineData("2026-11-21T12:00:00+02:00")]
        [InlineData("2026-11-21T10:00:00.123456Z")]
        public void Verify_PreservesExactTimestampStringWhenSigning(string exactTimestampHeader)
        {
            string sig = ComputeModernSignature(ReferenceBody, exactTimestampHeader);

            WebhookVerificationResult result = WebhookVerifier.Verify(
                ReferenceBody,
                exactTimestampHeader,
                sig,
                Secret,
                FixedClockOptions());

            Assert.True(result.IsValid);
            Assert.NotNull(result.Timestamp);
            Assert.Equal(TimeSpan.Zero, result.Timestamp!.Value.Offset);
            if (!exactTimestampHeader.Contains(".123456"))
            {
                Assert.Equal(FixedNow, result.Timestamp);
            }
        }

        [Theory]
        [InlineData("not-a-timestamp")]
        [InlineData("2026-11-21T10:00:00")]
        [InlineData("2026-11-21")]
        [InlineData("1795168800")]
        [InlineData("Sat, 21 Nov 2026 10:00:00 GMT")]
        [InlineData("   ")]
        [InlineData(" 2026-11-21T10:00:00Z ")]
        public void Verify_InvalidTimestampFormat_IsRejected(string badTimestamp)
        {
            string sig = ComputeModernSignature(ReferenceBody, badTimestamp);

            WebhookVerificationResult result = WebhookVerifier.Verify(
                ReferenceBody,
                badTimestamp,
                sig,
                Secret,
                FixedClockOptions());

            Assert.False(result.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.TimestampExpired, result.ErrorCode);
        }

        [Fact]
        public void Verify_MissingSignature_ReturnsMissingHeader()
        {
            WebhookVerificationResult result = WebhookVerifier.Verify(
                ReferenceBody,
                timestamp: ReferenceTimestamp,
                signature: null,
                secret: Secret,
                options: FixedClockOptions());

            Assert.False(result.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.MissingHeader, result.ErrorCode);
        }

        [Theory]
        [InlineData("deadbeef")]
        [InlineData("zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz")]
        [InlineData("0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")]
        [InlineData("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcde")]
        [InlineData("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef00")]
        [InlineData(" 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")]
        public void Verify_MalformedHexadecimalSignature_ReturnsInvalidSignature(string malformedSig)
        {
            WebhookVerificationResult result = WebhookVerifier.Verify(
                ReferenceBody,
                ReferenceTimestamp,
                malformedSig,
                Secret,
                FixedClockOptions());

            Assert.False(result.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.InvalidSignature, result.ErrorCode);
        }

        [Fact]
        public void Verify_ValidLegacySignatureWithOptIn_Succeeds()
        {
            Assert.Equal(ReferenceLegacySignature, ComputeLegacySignature(ReferenceBody));

            var headers = new Dictionary<string, string>
            {
                [WebhookHeaders.LegacySignature] = ReferenceLegacySignature,
            };

            WebhookVerificationResult result = WebhookVerifier.Verify(
                ReferenceBody,
                headers,
                Secret,
                FixedClockOptions(allowLegacy: true));

            Assert.True(result.IsValid);
            Assert.True(result.UsedLegacySignature);
            Assert.Null(result.Timestamp);
        }

        [Fact]
        public void Verify_ValidLegacySignatureAliasWithOptIn_Succeeds()
        {
            var headers = new Dictionary<string, string>
            {
                [WebhookHeaders.LegacySignatureAlias] = ComputeLegacySignature(ReferenceBody),
                [WebhookHeaders.LegacyTimestamp] = ReferenceTimestamp,
            };

            WebhookVerificationResult result = WebhookVerifier.Verify(
                ReferenceBody,
                headers,
                Secret,
                FixedClockOptions(allowLegacy: true));

            Assert.True(result.IsValid);
            Assert.True(result.UsedLegacySignature);
            Assert.Equal(FixedNow, result.Timestamp);
        }

        [Fact]
        public void Verify_LegacySignatureRejectedWithoutOptIn_ReturnsMissingHeader()
        {
            var headers = new Dictionary<string, string>
            {
                [WebhookHeaders.LegacySignature] = ComputeLegacySignature(ReferenceBody),
            };

            WebhookVerificationResult result = WebhookVerifier.Verify(
                ReferenceBody,
                headers,
                Secret,
                FixedClockOptions(allowLegacy: false));

            Assert.False(result.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.MissingHeader, result.ErrorCode);
        }

        [Fact]
        public void Verify_InvalidLegacySignatureWithOptIn_ReturnsInvalidSignature()
        {
            var headers = new Dictionary<string, string>
            {
                [WebhookHeaders.LegacySignature] = ComputeLegacySignature(ReferenceBody, secret: "wrong-secret"),
            };

            WebhookVerificationResult result = WebhookVerifier.Verify(
                ReferenceBody,
                headers,
                Secret,
                FixedClockOptions(allowLegacy: true));

            Assert.False(result.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.InvalidSignature, result.ErrorCode);
        }

        [Fact]
        public void Verify_LegacySignatureWithExpiredTimestamp_ReturnsTimestampExpired()
        {
            string expiredTs = FixedNow.AddSeconds(-301).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
            var headers = new Dictionary<string, string>
            {
                [WebhookHeaders.LegacySignature] = ComputeLegacySignature(ReferenceBody),
                [WebhookHeaders.LegacyTimestamp] = expiredTs,
            };

            WebhookVerificationResult result = WebhookVerifier.Verify(
                ReferenceBody,
                headers,
                Secret,
                FixedClockOptions(allowLegacy: true));

            Assert.False(result.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.TimestampExpired, result.ErrorCode);
        }

        [Fact]
        public void Verify_ModernVerificationFailure_NeverFallsBackToLegacy()
        {
            // Even when AllowLegacy=true and X-Webhook-Signature is valid, an invalid Stellar-Signature must fail.
            var headersInvalidModern = new Dictionary<string, string>
            {
                [WebhookHeaders.Timestamp] = ReferenceTimestamp,
                [WebhookHeaders.Signature] = ComputeModernSignature(ReferenceBody, ReferenceTimestamp, secret: "wrong"),
                [WebhookHeaders.LegacySignature] = ComputeLegacySignature(ReferenceBody),
            };

            WebhookVerificationResult invalidModernResult = WebhookVerifier.Verify(
                ReferenceBody,
                headersInvalidModern,
                Secret,
                FixedClockOptions(allowLegacy: true));

            Assert.False(invalidModernResult.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.InvalidSignature, invalidModernResult.ErrorCode);

            // Even when AllowLegacy=true and X-Webhook-Signature is valid, a modern signature without timestamp must fail.
            var headersMissingTimestamp = new Dictionary<string, string>
            {
                [WebhookHeaders.Signature] = ComputeModernSignature(ReferenceBody, ReferenceTimestamp),
                [WebhookHeaders.LegacySignature] = ComputeLegacySignature(ReferenceBody),
            };

            WebhookVerificationResult missingTsResult = WebhookVerifier.Verify(
                ReferenceBody,
                headersMissingTimestamp,
                Secret,
                FixedClockOptions(allowLegacy: true));

            Assert.False(missingTsResult.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.MissingHeader, missingTsResult.ErrorCode);

            // Even when AllowLegacy=true and X-Webhook-Signature is valid, an expired modern timestamp must fail.
            string expiredTs = FixedNow.AddSeconds(-301).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
            var headersExpiredModern = new Dictionary<string, string>
            {
                [WebhookHeaders.Timestamp] = expiredTs,
                [WebhookHeaders.Signature] = ComputeModernSignature(ReferenceBody, expiredTs),
                [WebhookHeaders.LegacySignature] = ComputeLegacySignature(ReferenceBody),
            };

            WebhookVerificationResult expiredModernResult = WebhookVerifier.Verify(
                ReferenceBody,
                headersExpiredModern,
                Secret,
                FixedClockOptions(allowLegacy: true));

            Assert.False(expiredModernResult.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.TimestampExpired, expiredModernResult.ErrorCode);

            // Even when AllowLegacy=true and X-Webhook-Signature is valid, a future modern timestamp must fail.
            string futureTs = FixedNow.AddSeconds(61).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
            var headersFutureModern = new Dictionary<string, string>
            {
                [WebhookHeaders.Timestamp] = futureTs,
                [WebhookHeaders.Signature] = ComputeModernSignature(ReferenceBody, futureTs),
                [WebhookHeaders.LegacySignature] = ComputeLegacySignature(ReferenceBody),
            };

            WebhookVerificationResult futureModernResult = WebhookVerifier.Verify(
                ReferenceBody,
                headersFutureModern,
                Secret,
                FixedClockOptions(allowLegacy: true));

            Assert.False(futureModernResult.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.TimestampTooFarInFuture, futureModernResult.ErrorCode);
        }

        [Fact]
        public void Verify_LegacySignatureEdgeCases_MalformedUppercaseAndFutureTimestamp()
        {
            // Uppercase legacy hex with opt-in succeeds
            var uppercaseHeaders = new Dictionary<string, string>
            {
                [WebhookHeaders.LegacySignature] = ReferenceLegacySignature.ToUpperInvariant(),
            };
            WebhookVerificationResult upperResult = WebhookVerifier.Verify(
                ReferenceBody,
                uppercaseHeaders,
                Secret,
                FixedClockOptions(allowLegacy: true));
            Assert.True(upperResult.IsValid);
            Assert.True(upperResult.UsedLegacySignature);

            // Malformed legacy hex with opt-in returns INVALID_SIGNATURE
            var malformedHeaders = new Dictionary<string, string>
            {
                [WebhookHeaders.LegacySignature] = "not-valid-hex",
            };
            WebhookVerificationResult malformedResult = WebhookVerifier.Verify(
                ReferenceBody,
                malformedHeaders,
                Secret,
                FixedClockOptions(allowLegacy: true));
            Assert.False(malformedResult.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.InvalidSignature, malformedResult.ErrorCode);

            // Legacy signature with too-far-in-future timestamp returns TIMESTAMP_TOO_FAR_IN_FUTURE
            string futureTs = FixedNow.AddSeconds(61).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
            var futureHeaders = new Dictionary<string, string>
            {
                [WebhookHeaders.LegacySignature] = ReferenceLegacySignature,
                [WebhookHeaders.LegacyTimestamp] = futureTs,
            };
            WebhookVerificationResult futureResult = WebhookVerifier.Verify(
                ReferenceBody,
                futureHeaders,
                Secret,
                FixedClockOptions(allowLegacy: true));
            Assert.False(futureResult.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.TimestampTooFarInFuture, futureResult.ErrorCode);
        }

        [Fact]
        public void Verify_MultiByteUtf8Body_MatchesCrossLanguageGoldenVector()
        {
            byte[] utf8Body = Encoding.UTF8.GetBytes("{\"event\":\"payment.received\",\"memo\":\"caf\u00e9 \u20ac \ud83d\ude80\"}");
            const string expectedGolden = "938533305409d6e310d9087c5d8d08f2d8eee70cc4158ac384b20d94fe780dc2";

            Assert.Equal(expectedGolden, ComputeModernSignature(utf8Body, ReferenceTimestamp));

            WebhookVerificationResult result = WebhookVerifier.Verify(
                utf8Body,
                ReferenceTimestamp,
                expectedGolden,
                Secret,
                FixedClockOptions());

            Assert.True(result.IsValid);
        }

        [Fact]
        public void Verify_ZeroToleranceAndNonUtcClockProvider_BehaveDeterministically()
        {
            var nonUtcClock = new DateTimeOffset(2026, 11, 21, 12, 0, 0, TimeSpan.FromHours(2));
            var zeroToleranceOptions = new WebhookVerificationOptions
            {
                Tolerance = TimeSpan.Zero,
                UtcNowProvider = () => nonUtcClock,
            };

            // Exact match at 10:00:00Z == 12:00:00+02:00 succeeds
            Assert.True(WebhookVerifier.Verify(ReferenceBody, ReferenceTimestamp, ReferenceModernSignature, Secret, zeroToleranceOptions).IsValid);

            // 1 millisecond older than zero tolerance is rejected as TIMESTAMP_EXPIRED
            string oneMsOld = FixedNow.AddMilliseconds(-1).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
            WebhookVerificationResult expired = WebhookVerifier.Verify(
                ReferenceBody,
                oneMsOld,
                ComputeModernSignature(ReferenceBody, oneMsOld),
                Secret,
                zeroToleranceOptions);
            Assert.False(expired.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.TimestampExpired, expired.ErrorCode);
        }

        [Fact]
        public void Verify_ModifiedJsonWhitespace_ReturnsInvalidSignature()
        {
            byte[] compactBody = Encoding.UTF8.GetBytes("{\"event\":\"payment.received\",\"id\":\"evt_123\"}");
            byte[] prettyBody = Encoding.UTF8.GetBytes("{ \"event\": \"payment.received\", \"id\": \"evt_123\" }");
            var headers = SignedHeaders(rawBody: compactBody);

            WebhookVerificationResult result = WebhookVerifier.Verify(
                prettyBody,
                headers,
                Secret,
                FixedClockOptions());

            Assert.False(result.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.InvalidSignature, result.ErrorCode);
        }

        [Fact]
        public void Verify_EmptyRequestBody_VerifiesRawBytesAccurately()
        {
            byte[] emptyBody = Array.Empty<byte>();

            // Valid modern signature computed over "<timestamp>." + empty body
            WebhookVerificationResult modernValid = WebhookVerifier.Verify(
                emptyBody,
                ReferenceTimestamp,
                ComputeModernSignature(emptyBody, ReferenceTimestamp),
                Secret,
                FixedClockOptions());
            Assert.True(modernValid.IsValid);

            // Signature computed over non-empty body fails against empty body
            WebhookVerificationResult modernInvalid = WebhookVerifier.Verify(
                emptyBody,
                ReferenceTimestamp,
                ComputeModernSignature(ReferenceBody, ReferenceTimestamp),
                Secret,
                FixedClockOptions());
            Assert.False(modernInvalid.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.InvalidSignature, modernInvalid.ErrorCode);

            // Valid legacy signature computed over empty body with explicit opt-in
            WebhookVerificationResult legacyValid = WebhookVerifier.Verify(
                emptyBody,
                timestamp: null,
                signature: null,
                secret: Secret,
                options: FixedClockOptions(allowLegacy: true),
                legacySignature: ComputeLegacySignature(emptyBody));
            Assert.True(legacyValid.IsValid);
            Assert.True(legacyValid.UsedLegacySignature);
        }

        [Fact]
        public void Verify_MissingRequiredHeaders_ReturnsMissingHeader()
        {
            // Empty headers map
            WebhookVerificationResult emptyHeaders = WebhookVerifier.Verify(
                ReferenceBody,
                new Dictionary<string, string>(),
                Secret,
                FixedClockOptions());
            Assert.False(emptyHeaders.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.MissingHeader, emptyHeaders.ErrorCode);

            // Signature present, timestamp missing
            WebhookVerificationResult missingTimestamp = WebhookVerifier.Verify(
                ReferenceBody,
                timestamp: null,
                signature: ComputeModernSignature(ReferenceBody, ReferenceTimestamp),
                secret: Secret,
                options: FixedClockOptions());
            Assert.False(missingTimestamp.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.MissingHeader, missingTimestamp.ErrorCode);

            // AllowLegacy enabled, but neither modern nor legacy signature is present
            WebhookVerificationResult missingLegacy = WebhookVerifier.Verify(
                ReferenceBody,
                new Dictionary<string, string> { [WebhookHeaders.Timestamp] = ReferenceTimestamp },
                Secret,
                FixedClockOptions(allowLegacy: true));
            Assert.False(missingLegacy.IsValid);
            Assert.Equal(WebhookVerificationErrorCode.MissingHeader, missingLegacy.ErrorCode);
        }

        [Fact]
        public void Verify_InvalidArguments_ThrowExpectedExceptions()
        {
            Assert.Throws<ArgumentNullException>(() =>
                WebhookVerifier.Verify(null!, ReferenceTimestamp, "abc", Secret));

            Assert.Throws<ArgumentNullException>(() =>
                WebhookVerifier.Verify(ReferenceBody, (IEnumerable<KeyValuePair<string, string>>)null!, Secret));

            Assert.Throws<ArgumentException>(() =>
                WebhookVerifier.Verify(ReferenceBody, ReferenceTimestamp, "abc", string.Empty));

            Assert.Throws<ArgumentOutOfRangeException>(() =>
                WebhookVerifier.Verify(
                    ReferenceBody,
                    ReferenceTimestamp,
                    "abc",
                    Secret,
                    new WebhookVerificationOptions { Tolerance = TimeSpan.FromSeconds(-1) }));
        }

        [Fact]
        public void ConstantTimeFallback_HandlesEqualDifferentAndMismatchedLengths()
        {
            byte[] a = new byte[32];
            byte[] b = new byte[32];
            for (int i = 0; i < 32; i++)
            {
                a[i] = (byte)i;
                b[i] = (byte)i;
            }

            Assert.True(ConstantTime.FixedTimeEqualsFallback(a, b));
            Assert.True(ConstantTime.FixedTimeEqualsFallback(Array.Empty<byte>(), Array.Empty<byte>()));

            // First byte differs
            byte[] diffFirst = (byte[])a.Clone();
            diffFirst[0] ^= 0x01;
            Assert.False(ConstantTime.FixedTimeEqualsFallback(a, diffFirst));

            // Last byte differs
            byte[] diffLast = (byte[])a.Clone();
            diffLast[31] ^= 0x80;
            Assert.False(ConstantTime.FixedTimeEqualsFallback(a, diffLast));

            // Different lengths or nulls
            Assert.False(ConstantTime.FixedTimeEqualsFallback(a, new byte[31]));
            Assert.False(ConstantTime.FixedTimeEqualsFallback(null!, b));
            Assert.False(ConstantTime.FixedTimeEqualsFallback(a, null!));
        }
    }
}
