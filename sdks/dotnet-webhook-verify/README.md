# StellarTags.WebhookVerify (.NET SDK)

Lightweight, zero-dependency .NET library for verifying Stellar Tags webhook HMAC-SHA256 signatures and enforcing timestamp replay protection.

Matches the canonical protocol specification in [`docs/webhook-signature-verification.md`](../../docs/webhook-signature-verification.md) and the reference Node (`packages/webhook-verify/`) and Python (`sdks/python-webhook-verify/`) implementations.

---

## Supported .NET Frameworks

`StellarTags.WebhookVerify` multi-targets:

- **`netstandard2.0`** — compatible with .NET Framework 4.6.1+, .NET Core 2.0+, and .NET 5–8+
- **`net8.0`** — modern .NET 8 LTS

### Constant-Time Comparison Compatibility

- On **`net8.0`**, signature comparison delegates directly to `System.Security.Cryptography.CryptographicOperations.FixedTimeEquals` and uses `HMACSHA256.HashData`.
- On **`netstandard2.0`**, `CryptographicOperations.FixedTimeEquals` is not part of the .NET Standard 2.0 API surface. This library uses a best-effort non-inlined, unoptimized (`MethodImplOptions.NoInlining | MethodImplOptions.NoOptimization`) XOR-accumulator comparison over decoded 32-byte SHA-256 digests modeled after `dotnet/runtime`'s managed implementation. Because managed JIT compilers and CPUs on legacy runtimes do not provide formal hardware constant-time guarantees, applications running on modern .NET should use the `net8.0` target (selected automatically by NuGet on .NET 8+).

---

## Installation

### Project Reference (Local / Source)

```bash
dotnet add reference path/to/sdks/dotnet-webhook-verify/src/StellarTags.WebhookVerify/StellarTags.WebhookVerify.csproj
```

### Build a Local NuGet Package

```bash
cd sdks/dotnet-webhook-verify
dotnet pack src/StellarTags.WebhookVerify/StellarTags.WebhookVerify.csproj -c Release
```

---

## Basic Usage

```csharp
using System.Text;
using StellarTags.WebhookVerify;

byte[] rawBody = Encoding.UTF8.GetBytes("{\"event\":\"payment.received\",\"id\":\"evt_123\"}");
string timestamp = "2026-11-21T10:00:00.000Z";
string signature = "<64-char-hex-hmac-sha256>";
string secret = Environment.GetEnvironmentVariable("STELLAR_WEBHOOK_SECRET")
    ?? throw new InvalidOperationException("STELLAR_WEBHOOK_SECRET is not configured.");

WebhookVerificationResult result = WebhookVerifier.Verify(
    rawBody: rawBody,
    timestamp: timestamp,
    signature: signature,
    secret: secret);

if (!result.IsValid)
{
    Console.Error.WriteLine($"Webhook rejected ({result.ErrorCode}): {result.ErrorMessage}");
    return;
}

// Or throw WebhookVerificationException on failure:
// result.ThrowIfInvalid();
```

You can also pass a header collection (`IEnumerable<KeyValuePair<string, string>>`), which is matched case-insensitively:

```csharp
var headers = new Dictionary<string, string>
{
    ["stellar-timestamp"] = timestamp,
    ["stellar-signature"] = signature,
};

WebhookVerificationResult result = WebhookVerifier.Verify(rawBody, headers, secret);
```

---

## ASP.NET Core Minimal-API Example

```csharp
using System.Text.Json;
using StellarTags.WebhookVerify;

var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();

string webhookSecret = Environment.GetEnvironmentVariable("STELLAR_WEBHOOK_SECRET")
    ?? throw new InvalidOperationException("Set STELLAR_WEBHOOK_SECRET before starting.");

app.MapPost("/webhooks/stellar-tags", async (HttpRequest request, CancellationToken cancellationToken) =>
{
    // Read the exact raw request body bytes BEFORE any JSON deserialization.
    using var buffer = new MemoryStream();
    await request.Body.CopyToAsync(buffer, cancellationToken);
    byte[] rawBody = buffer.ToArray();

    WebhookVerificationResult verification = WebhookVerifier.Verify(
        rawBody: rawBody,
        timestamp: request.Headers[WebhookHeaders.Timestamp].ToString(),
        signature: request.Headers[WebhookHeaders.Signature].ToString(),
        secret: webhookSecret);

    if (!verification.IsValid)
    {
        return Results.Json(
            new { valid = false, reason = verification.ErrorCode },
            statusCode: StatusCodes.Status401Unauthorized);
    }

    // Only deserialize the JSON payload AFTER cryptographic verification succeeds.
    using JsonDocument payload = JsonDocument.Parse(rawBody);
    string? eventType = payload.RootElement.TryGetProperty("event", out var prop)
        ? prop.GetString()
        : null;

    return Results.Ok(new { received = true, @event = eventType });
});

app.Run();
```

---

## Reading the Raw HTTP Request Body Correctly

HMAC-SHA256 signatures are computed over the **exact wire bytes** sent by Stellar Tags. Any whitespace change, property reordering, or re-serialization will invalidate the signature.

1. **Do not** bind a strongly typed model (`[FromBody] MyEvent payload`) in your endpoint signature before verifying. Model binding consumes and parses `request.Body`, discarding the original bytes.
2. Read `request.Body` directly into a `byte[]` (e.g., via `MemoryStream.CopyToAsync`) and pass those exact bytes to `WebhookVerifier.Verify(...)`.
3. If downstream middleware also needs to read `request.Body`, call `request.EnableBuffering()` before reading and reset `request.Body.Position = 0;` afterwards.
4. Enforce a reasonable maximum request body size in Kestrel/ASP.NET Core (`RequestSizeLimit` / `MaxRequestBodySize`) to prevent memory exhaustion.

---

## Header Requirements

| Header | Constant | Description |
|---|---|---|
| `Stellar-Signature` | `WebhookHeaders.Signature` | Hex-encoded HMAC-SHA256 of `UTF8(Stellar-Timestamp) + "." + raw_body`. Required for modern verification. |
| `Stellar-Timestamp` | `WebhookHeaders.Timestamp` | ISO 8601 UTC dispatch timestamp bound into `Stellar-Signature`. Required for modern verification. |
| `X-Webhook-Signature` | `WebhookHeaders.LegacySignature` | Legacy hex-encoded HMAC-SHA256 of `raw_body` only. Accepted **only** when `AllowLegacy = true`. |
| `X-Stellar-Tags-Signature` | `WebhookHeaders.LegacySignatureAlias` | Backward-compatible alias for `X-Webhook-Signature` (supported by the headers overload when `AllowLegacy = true`). |
| `X-Webhook-Timestamp` | `WebhookHeaders.LegacyTimestamp` | Legacy alias for `Stellar-Timestamp` (supported by the headers overload). |

Header names are matched case-insensitively when using the `IEnumerable<KeyValuePair<string, string>>` overload.

---

## Timestamp Validation Rules

`Stellar-Timestamp` must be a valid ISO 8601 timestamp with an explicit UTC designator (`Z`/`z`) or explicit timezone offset (`±HH:mm`). Timezone-naive strings and non-ISO dates are rejected.

| Condition | Result |
|---|---|
| Older than 5 minutes (`now - timestamp > 5m`) | Rejected (`TIMESTAMP_EXPIRED`) |
| More than 1 minute in the future (`timestamp - now > 1m`) | Rejected (`TIMESTAMP_TOO_FAR_IN_FUTURE`) |
| Exactly 5 minutes old or 1 minute in future | Accepted (boundary inclusive) |
| Invalid / unparseable / timezone-naive timestamp | Rejected (`TIMESTAMP_EXPIRED`) |
| Missing timestamp (modern verification) | Rejected (`MISSING_HEADER`) |

The exact `Stellar-Timestamp` header string received on the wire is preserved unmodified when constructing the signed message `UTF8(timestamp) + "." + raw_body`.

### Deterministic Time in Tests

Inject a fixed clock via `WebhookVerificationOptions.UtcNowProvider`:

```csharp
var options = new WebhookVerificationOptions
{
    UtcNowProvider = () => new DateTimeOffset(2026, 11, 21, 10, 0, 0, TimeSpan.Zero),
};
```

---

## Legacy Compatibility and Explicit Opt-In

Legacy body-only verification (`HMAC-SHA256(secret, raw_body)` via `X-Webhook-Signature`) is **disabled by default**.

To accept legacy webhooks during migration, explicitly opt in:

```csharp
var options = new WebhookVerificationOptions
{
    AllowLegacy = true,
};

WebhookVerificationResult result = WebhookVerifier.Verify(
    rawBody: rawBody,
    timestamp: request.Headers[WebhookHeaders.Timestamp].ToString(),
    signature: request.Headers[WebhookHeaders.Signature].ToString(),
    secret: webhookSecret,
    options: options,
    legacySignature: request.Headers[WebhookHeaders.LegacySignature].ToString());
```

Security guarantees for legacy mode:
- Disabled unless `AllowLegacy = true` is explicitly configured.
- **Never falls back to legacy verification when modern verification fails.** If `Stellar-Signature` is present and fails timestamp validation, missing-timestamp validation, or HMAC comparison, verification fails immediately even if a valid `X-Webhook-Signature` is also present.
- If a timestamp header (`Stellar-Timestamp` or `X-Webhook-Timestamp`) is provided alongside a legacy signature, timestamp freshness is still enforced.

---

## Verification Errors

Failed verifications return `WebhookVerificationResult` with `IsValid == false`, a canonical `ErrorCode` (`WebhookVerificationErrorCode`), and a human-readable `ErrorMessage`. Calling `result.ThrowIfInvalid()` throws `WebhookVerificationException` carrying the same `ErrorCode`.

| Error Code | Meaning |
|---|---|
| `MISSING_HEADER` | Required `Stellar-Signature` / `Stellar-Timestamp` header is absent (or `X-Webhook-Signature` is absent when `AllowLegacy = true`). |
| `INVALID_SIGNATURE` | Hex signature is malformed (not 64 hex chars) or HMAC-SHA256 digest does not match. |
| `TIMESTAMP_EXPIRED` | Timestamp is invalid/unparseable or older than the allowed tolerance (default 5 minutes). |
| `TIMESTAMP_TOO_FAR_IN_FUTURE` | Timestamp is more than 1 minute in the future. |

Configuration errors throw standard .NET argument exceptions:
- `ArgumentNullException` when `rawBody` or `headers` is `null`.
- `ArgumentException` when `secret` is `null` or empty.
- `ArgumentOutOfRangeException` when `options.Tolerance` is negative.

---

## Running Tests

From `sdks/dotnet-webhook-verify/`:

```bash
dotnet restore
dotnet build -warnaserror
dotnet test
```

Both `netstandard2.0` and `net8.0` library targets are compiled during `dotnet build -warnaserror`, and the xUnit test suite runs against `StellarTags.WebhookVerify`.

---

## Security Considerations

- **Fixed-time comparison**: Digests are always decoded from strict 64-character hex and compared via `CryptographicOperations.FixedTimeEquals` on `net8.0`, or a best-effort non-inlined, unoptimized XOR-accumulator fallback on `netstandard2.0` (prefer `net8.0` where available for the BCL primitive). Never use `==` or `string.Equals` on signatures.
- **Verify raw bytes first**: Always authenticate raw HTTP bytes before parsing JSON or executing business logic.
- **Replay protection**: Keep the default 5-minute past tolerance and 1-minute future skew, and de-duplicate webhook deliveries using `event_id`.
- **No silent downgrade**: Enabling `AllowLegacy = true` will never downgrade a failed modern `Stellar-Signature` verification.
- **Secret management**: Load webhook secrets from environment variables or a secret manager (see `.env.example`), never hardcode or commit real secrets, and rotate secrets immediately if exposure is suspected.
