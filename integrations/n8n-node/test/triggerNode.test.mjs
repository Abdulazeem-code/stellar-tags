import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { StellarTagsWebhookTrigger } from '../dist/nodes/StellarTagsWebhookTrigger/StellarTagsWebhookTrigger.node.js';

const SECRET = 'whsec_trigger_test_secret';

function createWebhookContext({
	rawBody,
	headers = {},
	secret = SECRET,
	events = ['*'],
	allowLegacySignature = false,
	toleranceSeconds = 300,
}) {
	let responseStatus = 200;
	let responseBody = null;

	const res = {
		status(code) {
			responseStatus = code;
			return this;
		},
		json(body) {
			responseBody = body;
			return this;
		},
	};

	const req = {
		rawBody,
		headers,
	};

	const context = {
		async getCredentials() {
			return {
				baseUrl: 'https://stellar-tags.onrender.com',
				webhookSecret: secret,
			};
		},
		getRequestObject() {
			return req;
		},
		getResponseObject() {
			return res;
		},
		getHeaderData() {
			return headers;
		},
		getNodeParameter(name, fallback) {
			if (name === 'events') return events;
			if (name === 'allowLegacySignature') return allowLegacySignature;
			if (name === 'toleranceSeconds') return toleranceSeconds;
			return fallback;
		},
		helpers: {
			returnJsonArray(data) {
				const list = Array.isArray(data) ? data : [data];
				return list.map((entry) => ({ json: entry }));
			},
		},
	};

	return {
		context,
		getResponse: () => ({ status: responseStatus, body: responseBody }),
	};
}

test('emits workflowData when Stellar-Signature and Stellar-Timestamp verify raw bytes', async () => {
	const trigger = new StellarTagsWebhookTrigger();
	const timestamp = new Date().toISOString();
	const rawBody = Buffer.from(
		JSON.stringify({
			event: 'payment_request.paid',
			event_id: 'req-1-paid',
			timestamp,
			network: 'testnet',
			data: {
				request_id: 'req-1',
				tag: 'alice*stellartags.xyz',
				amount_paid: '25.0000000',
			},
		}),
	);
	const signature = createHmac('sha256', SECRET)
		.update(Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), rawBody]))
		.digest('hex');

	const { context } = createWebhookContext({
		rawBody,
		headers: {
			'Stellar-Timestamp': timestamp,
			'Stellar-Signature': signature,
		},
	});

	const result = await trigger.webhook.call(context);
	assert.equal(result.noWebhookResponse, undefined);
	assert.equal(result.workflowData.length, 1);
	assert.equal(result.workflowData[0][0].json.event, 'payment_request.paid');
	assert.equal(result.workflowData[0][0].json.event_id, 'req-1-paid');
});

test('rejects invalid signature with 401 and does not emit workflowData', async () => {
	const trigger = new StellarTagsWebhookTrigger();
	const timestamp = new Date().toISOString();
	const rawBody = Buffer.from('{"event":"payment.received","event_id":"evt-1"}');

	const { context, getResponse } = createWebhookContext({
		rawBody,
		headers: {
			'Stellar-Timestamp': timestamp,
			'Stellar-Signature': 'a'.repeat(64),
		},
	});

	const result = await trigger.webhook.call(context);
	assert.deepEqual(result, { noWebhookResponse: true });
	assert.equal(getResponse().status, 401);
	assert.equal(getResponse().body.reason, 'INVALID_SIGNATURE');
});

test('rejects when rawBody is unavailable rather than re-serializing JSON', async () => {
	const trigger = new StellarTagsWebhookTrigger();
	const { context, getResponse } = createWebhookContext({
		rawBody: undefined,
		headers: {
			'Stellar-Timestamp': new Date().toISOString(),
			'Stellar-Signature': 'a'.repeat(64),
		},
	});

	const result = await trigger.webhook.call(context);
	assert.deepEqual(result, { noWebhookResponse: true });
	assert.equal(getResponse().status, 400);
	assert.equal(getResponse().body.reason, 'INVALID_PAYLOAD');
});

test('filters verified events according to selected Events parameter', async () => {
	const trigger = new StellarTagsWebhookTrigger();
	const timestamp = new Date().toISOString();
	const rawBody = Buffer.from(
		JSON.stringify({
			event: 'payment.received',
			event_id: 'evt-99',
			timestamp,
		}),
	);
	const signature = createHmac('sha256', SECRET)
		.update(Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), rawBody]))
		.digest('hex');

	const { context, getResponse } = createWebhookContext({
		rawBody,
		headers: {
			'Stellar-Timestamp': timestamp,
			'Stellar-Signature': signature,
		},
		events: ['payment_request.paid'],
	});

	const result = await trigger.webhook.call(context);
	assert.deepEqual(result, { noWebhookResponse: true });
	assert.equal(getResponse().status, 200);
	assert.equal(getResponse().body.ignored, true);
});

test('supports allowLegacySignature opt-in and complete webhookMethods lifecycle', async () => {
	const trigger = new StellarTagsWebhookTrigger();
	const rawBody = Buffer.from('{"event":"payment.received","event_id":"legacy-1"}');
	const legacySig = createHmac('sha256', SECRET).update(rawBody).digest('hex');

	const denied = createWebhookContext({
		rawBody,
		headers: { 'X-Webhook-Signature': legacySig },
		allowLegacySignature: false,
	});
	const deniedResult = await trigger.webhook.call(denied.context);
	assert.deepEqual(deniedResult, { noWebhookResponse: true });
	assert.equal(denied.getResponse().status, 401);

	const allowed = createWebhookContext({
		rawBody,
		headers: { 'X-Webhook-Signature': legacySig },
		allowLegacySignature: true,
	});
	const allowedResult = await trigger.webhook.call(allowed.context);
	assert.equal(allowedResult.workflowData[0][0].json.event_id, 'legacy-1');

	assert.equal(await trigger.webhookMethods.default.checkExists.call({}), true);
	assert.equal(await trigger.webhookMethods.default.create.call({}), true);
	assert.equal(await trigger.webhookMethods.default.delete.call({}), true);
});

test('calls readRawBody when rawBody is not yet populated and handles invalid secret or tolerance', async () => {
	const trigger = new StellarTagsWebhookTrigger();
	const timestamp = new Date().toISOString();
	const rawBuffer = Buffer.from(
		JSON.stringify({ event: 'payment_request.expired', event_id: 'req-2-expired', timestamp }),
	);
	const signature = createHmac('sha256', SECRET)
		.update(Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), rawBuffer]))
		.digest('hex');

	const missingSecret = createWebhookContext({
		rawBody: rawBuffer,
		headers: { 'Stellar-Timestamp': timestamp, 'Stellar-Signature': signature },
		secret: '',
	});
	assert.deepEqual(await trigger.webhook.call(missingSecret.context), { noWebhookResponse: true });
	assert.equal(missingSecret.getResponse().status, 500);

	const invalidTolerance = createWebhookContext({
		rawBody: rawBuffer,
		headers: { 'Stellar-Timestamp': timestamp, 'Stellar-Signature': signature },
		toleranceSeconds: -5,
	});
	assert.deepEqual(await trigger.webhook.call(invalidTolerance.context), { noWebhookResponse: true });
	assert.equal(invalidTolerance.getResponse().status, 400);

	const lazyCtx = createWebhookContext({
		rawBody: undefined,
		headers: { 'Stellar-Timestamp': timestamp, 'Stellar-Signature': signature },
	});
	const reqObj = lazyCtx.context.getRequestObject();
	reqObj.readRawBody = async () => {
		reqObj.rawBody = rawBuffer;
	};
	const lazyResult = await trigger.webhook.call(lazyCtx.context);
	assert.equal(lazyResult.workflowData[0][0].json.event, 'payment_request.expired');
});
