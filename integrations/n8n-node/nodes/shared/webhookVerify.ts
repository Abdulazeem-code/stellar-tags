import { createHmac, timingSafeEqual } from 'node:crypto';

export type WebhookVerificationFailureReason =
	| 'MISSING_HEADER'
	| 'INVALID_SIGNATURE'
	| 'TIMESTAMP_EXPIRED'
	| 'TIMESTAMP_TOO_FAR_IN_FUTURE'
	| 'INVALID_PAYLOAD';

export interface VerifyWebhookOptions {
	rawBody: Buffer | string;
	headers: Readonly<Record<string, string | readonly string[] | undefined>>;
	secret: string;
	toleranceSeconds?: number;
	now?: Date;
	allowLegacy?: boolean;
}

export type WebhookVerificationResult =
	| { valid: true; payload: Record<string, unknown>; scheme: 'stellar-signature' | 'legacy' }
	| { valid: false; reason: WebhookVerificationFailureReason; message: string };

export const DEFAULT_TOLERANCE_SECONDS = 300;
export const FUTURE_SKEW_SECONDS = 60;

const SIGNATURE_PATTERN = /^[a-f\d]{64}$/i;
const ISO_TIMESTAMP_WITH_TZ = /(?:Z|[+-]\d{2}:?\d{2})$/i;

function headerValue(
	headers: VerifyWebhookOptions['headers'],
	name: string,
): string | undefined {
	const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name);
	if (!key) return undefined;
	const value = headers[key];
	if (typeof value === 'string') return value || undefined;
	const first = value?.[0];
	return first || undefined;
}

function checkTimestamp(
	timestamp: string,
	nowSeconds: number,
	toleranceSeconds: number,
): { reason: 'TIMESTAMP_EXPIRED' | 'TIMESTAMP_TOO_FAR_IN_FUTURE'; message: string } | undefined {
	if (!ISO_TIMESTAMP_WITH_TZ.test(timestamp)) {
		return {
			reason: 'TIMESTAMP_EXPIRED',
			message: 'Webhook timestamp must be an ISO-8601 UTC string',
		};
	}

	const timestampMs = Date.parse(timestamp);
	if (!Number.isFinite(timestampMs)) {
		return {
			reason: 'TIMESTAMP_EXPIRED',
			message: 'Webhook timestamp is not a valid ISO-8601 date',
		};
	}

	const timestampSeconds = timestampMs / 1000;
	if (nowSeconds - timestampSeconds > toleranceSeconds) {
		return {
			reason: 'TIMESTAMP_EXPIRED',
			message: 'Webhook timestamp is expired',
		};
	}
	if (timestampSeconds - nowSeconds > FUTURE_SKEW_SECONDS) {
		return {
			reason: 'TIMESTAMP_TOO_FAR_IN_FUTURE',
			message: 'Webhook timestamp is too far in the future',
		};
	}

	return undefined;
}

function matchesSignature(secret: string, message: Buffer, signature: string): boolean {
	if (!secret || !SIGNATURE_PATTERN.test(signature)) {
		return false;
	}
	const received = Buffer.from(signature, 'hex');
	const expected = createHmac('sha256', secret).update(message).digest();
	return received.length === expected.length && timingSafeEqual(expected, received);
}

function parsePayload(
	rawBody: Buffer,
	scheme: 'stellar-signature' | 'legacy',
): WebhookVerificationResult {
	try {
		const payload: unknown = JSON.parse(rawBody.toString('utf8'));
		if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
			return {
				valid: false,
				reason: 'INVALID_PAYLOAD',
				message: 'Webhook payload must be a JSON object',
			};
		}
		return {
			valid: true,
			payload: payload as Record<string, unknown>,
			scheme,
		};
	} catch {
		return {
			valid: false,
			reason: 'INVALID_PAYLOAD',
			message: 'Webhook body is not valid JSON',
		};
	}
}

export function verifyWebhookSignature(options: VerifyWebhookOptions): WebhookVerificationResult {
	const toleranceSeconds = options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
	if (!Number.isFinite(toleranceSeconds) || toleranceSeconds < 0) {
		throw new RangeError('toleranceSeconds must be a non-negative finite number');
	}

	const rawBody = Buffer.isBuffer(options.rawBody)
		? options.rawBody
		: Buffer.from(options.rawBody, 'utf8');
	const nowSeconds = (options.now?.getTime() ?? Date.now()) / 1000;

	const signature = headerValue(options.headers, 'stellar-signature');
	const timestamp =
		headerValue(options.headers, 'stellar-timestamp') ??
		headerValue(options.headers, 'x-webhook-timestamp');

	if (signature && timestamp) {
		const timestampError = checkTimestamp(timestamp, nowSeconds, toleranceSeconds);
		if (timestampError) {
			return {
				valid: false,
				reason: timestampError.reason,
				message: timestampError.message,
			};
		}

		const message = Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), rawBody]);
		if (!matchesSignature(options.secret, message, signature)) {
			return {
				valid: false,
				reason: 'INVALID_SIGNATURE',
				message: 'Stellar-Signature verification failed',
			};
		}

		return parsePayload(rawBody, 'stellar-signature');
	}

	if (!options.allowLegacy) {
		return {
			valid: false,
			reason: 'MISSING_HEADER',
			message: 'Missing required Stellar-Signature or Stellar-Timestamp header',
		};
	}

	const legacySignature =
		headerValue(options.headers, 'x-webhook-signature') ??
		headerValue(options.headers, 'x-stellar-tags-signature');
	if (!legacySignature) {
		return {
			valid: false,
			reason: 'MISSING_HEADER',
			message: 'Missing required X-Webhook-Signature header',
		};
	}

	if (timestamp) {
		const timestampError = checkTimestamp(timestamp, nowSeconds, toleranceSeconds);
		if (timestampError) {
			return {
				valid: false,
				reason: timestampError.reason,
				message: timestampError.message,
			};
		}
	}

	if (!matchesSignature(options.secret, rawBody, legacySignature)) {
		return {
			valid: false,
			reason: 'INVALID_SIGNATURE',
			message: 'Legacy X-Webhook-Signature verification failed',
		};
	}

	return parsePayload(rawBody, 'legacy');
}
