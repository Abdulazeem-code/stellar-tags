// Package webhookverify provides dependency-free HMAC-SHA256 verification for
// Stellar Tags webhooks using only the Go standard library.
//
// Stellar Tags signs webhook deliveries with a timestamp-bound HMAC-SHA256
// digest in the Stellar-Signature header over the message:
//
//	<Stellar-Timestamp> + "." + <raw JSON body>
//
// Always pass the exact raw request body bytes received over the wire. Never
// parse and re-serialize JSON prior to verification.
//
// By default, timestamps older than 5 minutes (DefaultTolerance) or more than
// 1 minute in the future (DefaultFutureSkew) are rejected. Legacy body-only
// signatures (X-Webhook-Signature and X-Stellar-Tags-Signature) are rejected
// unless explicitly enabled with WithAllowLegacy(true).
//
// For net/http servers, Middleware verifies incoming requests before invoking
// the downstream handler, restores r.Body, and exposes the verified *Payload
// and raw body bytes through PayloadFromContext and RawBodyFromContext.
package webhookverify
