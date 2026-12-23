import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { verifyWebhookSignature } from '../dist/nodes/shared/webhookVerify.js';

const SECRET = 'whsec_test_signing_secret';
const NOW = new Date('2026-11-21T10:00:00.000Z');
const TIMESTAMP = NOW.toISOString();
const RAW_BODY = Buffer.from(
	'{"event": "payment_request.paid",  "event_id":"req-1-paid", "timestamp":"2026-11-21T10:00:00.000Z"}',
);

function signHmac(message, secret = SECRET) {
	return createHmac('sha256', secret).update(message).digest('hex');
}

function makeSignedHeaders(body = RAW_BODY, timestamp = TIMESTAMP, secret = SECRET) {
	return {
		'Stellar-Timestamp': timestamp,
		'Stellar-Signature': signHmac(
			Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), body]),
			secret,
		),
	};
}

test('accepts valid timestamp-bound Stellar-Signature over exact raw bytes', () => {
	const result = verifyWebhookSignature({
		rawBody: RAW_BODY,
		headers: makeSignedHeaders(),
		secret: SECRET,
		now: NOW,
	});

	assert.equal(result.valid, true);
	assert.equal(result.scheme, 'stellar-signature');
	assert.deepEqual(result.payload, {
		event: 'payment_request.paid',
		event_id: 'req-1-paid',
		timestamp: '2026-11-21T10:00:00.000Z',
	});
});

test('verifies raw bytes rather than re-serialized JSON', () => {
	const headers = makeSignedHeaders(RAW_BODY);
	const reserialized = Buffer.from(JSON.stringify(JSON.parse(RAW_BODY.toString('utf8'))));

	const result = verifyWebhookSignature({
		rawBody: reserialized,
		headers,
		secret: SECRET,
		now: NOW,
	});

	assert.equal(result.valid, false);
	assert.equal(result.reason, 'INVALID_SIGNATURE');
});

test('rejects wrong secret and tampered payload', () => {
	const wrongSecret = verifyWebhookSignature({
		rawBody: RAW_BODY,
		headers: makeSignedHeaders(RAW_BODY, TIMESTAMP, 'wrong-secret'),
		secret: SECRET,
		now: NOW,
	});
	assert.equal(wrongSecret.valid, false);
	assert.equal(wrongSecret.reason, 'INVALID_SIGNATURE');

	const tamperedBody = verifyWebhookSignature({
		rawBody: Buffer.from('{"event":"payment_request.cancelled"}'),
		headers: makeSignedHeaders(),
		secret: SECRET,
		now: NOW,
	});
	assert.equal(tamperedBody.valid, false);
	assert.equal(tamperedBody.reason, 'INVALID_SIGNATURE');
});

test('reads headers case-insensitively and requires both headers by default', () => {
	const headers = makeSignedHeaders();
	const result = verifyWebhookSignature({
		rawBody: RAW_BODY,
		headers: {
			'stellar-timestamp': [headers['Stellar-Timestamp']],
			'STELLAR-SIGNATURE': headers['Stellar-Signature'],
		},
		secret: SECRET,
		now: NOW,
	});
	assert.equal(result.valid, true);

	const missing = verifyWebhookSignature({
		rawBody: RAW_BODY,
		headers: {},
		secret: SECRET,
		now: NOW,
	});
	assert.equal(missing.valid, false);
	assert.equal(missing.reason, 'MISSING_HEADER');
});

test('rejects expired, future, and non-UTC timestamps', () => {
	const expired = new Date(NOW.getTime() - 301_000).toISOString();
	const future = new Date(NOW.getTime() + 61_000).toISOString();

	const expiredResult = verifyWebhookSignature({
		rawBody: RAW_BODY,
		headers: makeSignedHeaders(RAW_BODY, expired),
		secret: SECRET,
		now: NOW,
	});
	assert.equal(expiredResult.valid, false);
	assert.equal(expiredResult.reason, 'TIMESTAMP_EXPIRED');

	const futureResult = verifyWebhookSignature({
		rawBody: RAW_BODY,
		headers: makeSignedHeaders(RAW_BODY, future),
		secret: SECRET,
		now: NOW,
	});
	assert.equal(futureResult.valid, false);
	assert.equal(futureResult.reason, 'TIMESTAMP_TOO_FAR_IN_FUTURE');

	const noTimezoneResult = verifyWebhookSignature({
		rawBody: RAW_BODY,
		headers: makeSignedHeaders(RAW_BODY, '2026-11-21T10:00:00'),
		secret: SECRET,
		now: NOW,
	});
	assert.equal(noTimezoneResult.valid, false);
	assert.equal(noTimezoneResult.reason, 'TIMESTAMP_EXPIRED');
});

test('accepts boundary timestamps within 5m past and 1m future', () => {
	const pastBoundary = new Date(NOW.getTime() - 300_000).toISOString();
	const futureBoundary = new Date(NOW.getTime() + 60_000).toISOString();

	assert.equal(
		verifyWebhookSignature({
			rawBody: RAW_BODY,
			headers: makeSignedHeaders(RAW_BODY, pastBoundary),
			secret: SECRET,
			now: NOW,
		}).valid,
		true,
	);
	assert.equal(
		verifyWebhookSignature({
			rawBody: RAW_BODY,
			headers: makeSignedHeaders(RAW_BODY, futureBoundary),
			secret: SECRET,
			now: NOW,
		}).valid,
		true,
	);
});

test('requires explicit opt-in for legacy X-Webhook-Signature and never bypasses failed Stellar-Signature', () => {
	const legacyHeaders = {
		'X-Webhook-Signature': signHmac(RAW_BODY),
	};

	const rejected = verifyWebhookSignature({
		rawBody: RAW_BODY,
		headers: legacyHeaders,
		secret: SECRET,
		now: NOW,
	});
	assert.equal(rejected.valid, false);
	assert.equal(rejected.reason, 'MISSING_HEADER');

	const accepted = verifyWebhookSignature({
		rawBody: RAW_BODY,
		headers: legacyHeaders,
		secret: SECRET,
		now: NOW,
		allowLegacy: true,
	});
	assert.equal(accepted.valid, true);
	assert.equal(accepted.scheme, 'legacy');

	const mixedTampered = verifyWebhookSignature({
		rawBody: RAW_BODY,
		headers: {
			...legacyHeaders,
			'Stellar-Timestamp': TIMESTAMP,
			'Stellar-Signature': '0'.repeat(64),
		},
		secret: SECRET,
		now: NOW,
		allowLegacy: true,
	});
	assert.equal(mixedTampered.valid, false);
	assert.equal(mixedTampered.reason, 'INVALID_SIGNATURE');
});

test('rejects invalid JSON and non-object payloads after signature check', () => {
	const nonJson = Buffer.from('not-json');
	const nonJsonResult = verifyWebhookSignature({
		rawBody: nonJson,
		headers: makeSignedHeaders(nonJson),
		secret: SECRET,
		now: NOW,
	});
	assert.equal(nonJsonResult.valid, false);
	assert.equal(nonJsonResult.reason, 'INVALID_PAYLOAD');

	const arrayBody = Buffer.from('[1, 2, 3]');
	const arrayResult = verifyWebhookSignature({
		rawBody: arrayBody,
		headers: makeSignedHeaders(arrayBody),
		secret: SECRET,
		now: NOW,
	});
	assert.equal(arrayResult.valid, false);
	assert.equal(arrayResult.reason, 'INVALID_PAYLOAD');
});

test('throws RangeError for invalid toleranceSeconds', () => {
	assert.throws(
		() =>
			verifyWebhookSignature({
				rawBody: RAW_BODY,
				headers: makeSignedHeaders(),
				secret: SECRET,
				toleranceSeconds: -1,
			}),
		RangeError,
	);
});

test('handles multi-byte UTF-8 raw bytes and legacy timestamp freshness', () => {
	const utf8Body = Buffer.from('{"memo":"café — €25","event":"payment.received"}', 'utf8');
	const result = verifyWebhookSignature({
		rawBody: utf8Body,
		headers: makeSignedHeaders(utf8Body),
		secret: SECRET,
		now: NOW,
	});
	assert.equal(result.valid, true);
	assert.equal(result.payload.memo, 'café — €25');

	const expiredLegacy = verifyWebhookSignature({
		rawBody: utf8Body,
		headers: {
			'X-Stellar-Tags-Signature': signHmac(utf8Body),
			'X-Webhook-Timestamp': new Date(NOW.getTime() - 301_000).toISOString(),
		},
		secret: SECRET,
		now: NOW,
		allowLegacy: true,
	});
	assert.equal(expiredLegacy.valid, false);
	assert.equal(expiredLegacy.reason, 'TIMESTAMP_EXPIRED');

	const validAlias = verifyWebhookSignature({
		rawBody: utf8Body,
		headers: {
			'X-Stellar-Tags-Signature': signHmac(utf8Body),
		},
		secret: SECRET,
		now: NOW,
		allowLegacy: true,
	});
	assert.equal(validAlias.valid, true);
	assert.equal(validAlias.scheme, 'legacy');
});

test('rejects empty secret without throwing', () => {
	const result = verifyWebhookSignature({
		rawBody: RAW_BODY,
		headers: makeSignedHeaders(RAW_BODY, TIMESTAMP, ''),
		secret: '',
		now: NOW,
	});
	assert.equal(result.valid, false);
	assert.equal(result.reason, 'INVALID_SIGNATURE');
});
