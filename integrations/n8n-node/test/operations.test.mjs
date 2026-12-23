import assert from 'node:assert/strict';
import test from 'node:test';
import { StellarTags } from '../dist/nodes/StellarTags/StellarTags.node.js';

const VALID_ADDRESS = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';

function createExecuteContext({ items, parameters, responses, continueOnFail = false }) {
	const requests = [];
	const node = {
		id: 'node-1',
		name: 'Stellar Tags',
		type: 'n8n-nodes-stellar-tags.stellarTags',
		typeVersion: 1,
		position: [0, 0],
		parameters: {},
	};

	const context = {
		getInputData() {
			return items;
		},
		getNode() {
			return node;
		},
		continueOnFail() {
			return continueOnFail;
		},
		getNodeParameter(name, itemIndex, fallback) {
			const itemParams = parameters[itemIndex] ?? {};
			return name in itemParams ? itemParams[name] : fallback;
		},
		helpers: {
			async httpRequest(options) {
				requests.push(options);
				const handler = responses.shift();
				if (!handler) {
					throw new Error(`Unexpected HTTP request: ${options.url}`);
				}
				if (typeof handler === 'function') {
					return handler(options);
				}
				return handler;
			},
		},
	};

	return { context, requests };
}

test('Resolve Tag queries SEP-0002 federation endpoint and returns resolved account', async () => {
	const node = new StellarTags();
	const { context, requests } = createExecuteContext({
		items: [{ json: {} }],
		parameters: [
			{
				operation: 'resolveTag',
				tag: ' Alice*stellar-tags.onrender.com ',
				options: {},
			},
		],
		responses: [
			{
				statusCode: 200,
				headers: {},
				body: {
					stellar_address: 'alice*stellar-tags.onrender.com',
					account_id: VALID_ADDRESS,
					memo_type: 'text',
					memo: 'inv-42',
				},
			},
		],
	});

	const [output] = await node.execute.call(context);
	assert.equal(requests.length, 1);
	assert.equal(requests[0].url, 'https://stellar-tags.onrender.com/federation');
	assert.deepEqual(requests[0].qs, {
		q: 'alice*stellar-tags.onrender.com',
		type: 'name',
	});
	assert.deepEqual(output, [
		{
			json: {
				found: true,
				stellar_address: 'alice*stellar-tags.onrender.com',
				account_id: VALID_ADDRESS,
				memo_type: 'text',
				memo: 'inv-42',
			},
			pairedItem: { item: 0 },
		},
	]);
});

test('Resolve Tag supports stellar.toml discovery when enabled', async () => {
	const node = new StellarTags();
	const { context, requests } = createExecuteContext({
		items: [{ json: {} }],
		parameters: [
			{
				operation: 'resolveTag',
				tag: 'alice*stellartags.xyz',
				options: {
					discoverFederationServer: true,
				},
			},
		],
		responses: [
			{
				statusCode: 200,
				headers: {},
				body: 'VERSION="2.0.0"\nFEDERATION_SERVER="https://stellar-tags.onrender.com/federation"\n',
			},
			{
				statusCode: 200,
				headers: {},
				body: {
					stellar_address: 'alice*stellartags.xyz',
					account_id: VALID_ADDRESS,
				},
			},
		],
	});

	const [output] = await node.execute.call(context);
	assert.equal(requests[0].url, 'https://stellartags.xyz/.well-known/stellar.toml');
	assert.equal(requests[1].url, 'https://stellar-tags.onrender.com/federation');
	assert.equal(output[0].json.account_id, VALID_ADDRESS);
});

test('Lookup Address validates address checksum and queries /lookup', async () => {
	const node = new StellarTags();
	const { context, requests } = createExecuteContext({
		items: [{ json: {} }],
		parameters: [
			{
				operation: 'lookupAddress',
				address: VALID_ADDRESS,
				options: {
					baseUrl: 'https://stellar-tags.onrender.com/api/v1/',
				},
			},
		],
		responses: [
			{
				statusCode: 200,
				headers: {},
				body: {
					username: 'alice*stellar-tags.onrender.com',
					address: VALID_ADDRESS,
				},
			},
		],
	});

	const [output] = await node.execute.call(context);
	assert.equal(requests[0].url, 'https://stellar-tags.onrender.com/api/v1/lookup');
	assert.deepEqual(requests[0].qs, { address: VALID_ADDRESS });
	assert.deepEqual(output[0].json, {
		found: true,
		username: 'alice*stellar-tags.onrender.com',
		address: VALID_ADDRESS,
	});
});

test('Lookup Address rejects invalid Stellar public key before sending request', async () => {
	const node = new StellarTags();
	const { context, requests } = createExecuteContext({
		items: [{ json: {} }],
		parameters: [
			{
				operation: 'lookupAddress',
				address: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN8',
				options: {},
			},
		],
		responses: [],
	});

	await assert.rejects(() => node.execute.call(context), /Invalid Stellar public key/);
	assert.equal(requests.length, 0);
});

test('Get Payment Request fetches and unwraps request data', async () => {
	const node = new StellarTags();
	const requestData = {
		id: '2c80a413-18d7-5a51-990e-449b21996106',
		tag: 'alice*stellartags.xyz',
		destination: VALID_ADDRESS,
		amount: '25',
		asset: 'XLM',
		memoType: 'text',
		memo: 'invoice-42',
		description: 'Order #42',
		status: 'paid',
		expiresAt: '2026-11-25T12:00:00.000Z',
		paidAt: '2026-11-24T12:05:00.000Z',
		transactionHash: '3389e9f0abc123',
	};

	const { context, requests } = createExecuteContext({
		items: [{ json: {} }],
		parameters: [
			{
				operation: 'getPaymentRequest',
				paymentRequestId: '2c80a413-18d7-5a51-990e-449b21996106',
				options: {},
			},
		],
		responses: [
			{
				statusCode: 200,
				headers: {},
				body: {
					ok: true,
					data: requestData,
				},
			},
		],
	});

	const [output] = await node.execute.call(context);
	assert.equal(
		requests[0].url,
		'https://stellar-tags.onrender.com/payment-requests/2c80a413-18d7-5a51-990e-449b21996106',
	);
	assert.deepEqual(output[0].json, {
		found: true,
		...requestData,
	});
});

test('handles 404 errors with NodeApiError or ignoreNotFound and supports continueOnFail', async () => {
	const node = new StellarTags();

	const failCtx = createExecuteContext({
		items: [{ json: {} }],
		parameters: [
			{
				operation: 'getPaymentRequest',
				paymentRequestId: 'missing-id',
				options: {},
			},
		],
		responses: [
			{
				statusCode: 404,
				headers: {},
				body: {
					success: false,
					error: {
						code: 'NOT_FOUND',
						message: 'Payment request not found',
					},
				},
			},
		],
	});
	await assert.rejects(() => node.execute.call(failCtx.context), /Payment request not found/);

	const ignoreCtx = createExecuteContext({
		items: [{ json: {} }],
		parameters: [
			{
				operation: 'resolveTag',
				tag: 'unknown*stellar-tags.onrender.com',
				options: { ignoreNotFound: true },
			},
		],
		responses: [{ statusCode: 404, headers: {}, body: { error: 'Name tag not found' } }],
	});
	const [ignoredOutput] = await node.execute.call(ignoreCtx.context);
	assert.deepEqual(ignoredOutput[0].json, {
		found: false,
		stellar_address: 'unknown*stellar-tags.onrender.com',
	});

	const continueCtx = createExecuteContext({
		items: [{ json: {} }, { json: {} }],
		parameters: [
			{
				operation: 'resolveTag',
				tag: 'bad-tag',
				options: {},
			},
			{
				operation: 'lookupAddress',
				address: VALID_ADDRESS,
				options: {},
			},
		],
		responses: [
			{
				statusCode: 200,
				headers: {},
				body: {
					username: 'alice*stellar-tags.onrender.com',
					address: VALID_ADDRESS,
				},
			},
		],
		continueOnFail: true,
	});
	const [continuedOutput] = await node.execute.call(continueCtx.context);
	assert.equal(continuedOutput.length, 2);
	assert.match(continuedOutput[0].json.error, /Invalid Stellar tag format/);
	assert.deepEqual(continuedOutput[0].pairedItem, { item: 0 });
	assert.equal(continuedOutput[1].json.username, 'alice*stellar-tags.onrender.com');
	assert.deepEqual(continuedOutput[1].pairedItem, { item: 1 });
});

test('validates options, stellar.toml errors, and 500 API error envelopes', async () => {
	const node = new StellarTags();

	const missingTomlServerCtx = createExecuteContext({
		items: [{ json: {} }],
		parameters: [
			{
				operation: 'resolveTag',
				tag: 'alice*stellartags.xyz',
				options: { discoverFederationServer: true },
			},
		],
		responses: [
			{
				statusCode: 200,
				headers: {},
				body: 'VERSION="2.0.0"\n[ACCOUNTS]\nFEDERATION_SERVER="https://ignored.example"\n',
			},
		],
	});
	await assert.rejects(
		() => node.execute.call(missingTomlServerCtx.context),
		/FEDERATION_SERVER not found/,
	);

	const invalidTimeoutCtx = createExecuteContext({
		items: [{ json: {} }],
		parameters: [
			{
				operation: 'getPaymentRequest',
				paymentRequestId: 'req-1',
				options: { timeoutMs: 0 },
			},
		],
		responses: [],
	});
	await assert.rejects(
		() => node.execute.call(invalidTimeoutCtx.context),
		/Timeout must be a positive number/,
	);

	const serverErrorCtx = createExecuteContext({
		items: [{ json: {} }],
		parameters: [
			{
				operation: 'lookupAddress',
				address: VALID_ADDRESS,
				options: {},
			},
		],
		responses: [
			{
				statusCode: 500,
				headers: {},
				body: {
					success: false,
					error: {
						code: 'INTERNAL_ERROR',
						message: 'Database lookup failed',
					},
				},
			},
		],
	});
	await assert.rejects(
		() => node.execute.call(serverErrorCtx.context),
		/Database lookup failed/,
	);
});
