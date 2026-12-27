import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';
import { DEFAULT_TOLERANCE_SECONDS, verifyWebhookSignature } from '../shared/webhookVerify';

export class StellarTagsWebhookTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Stellar Tags Webhook Trigger',
		name: 'stellarTagsWebhookTrigger',
		icon: {
			light: 'file:stellarTags.svg',
			dark: 'file:stellarTags.dark.svg',
		},
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Verifies incoming Stellar Tags webhook signatures and emits events',
		defaults: {
			name: 'Stellar Tags Webhook Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'stellarTagsApi',
				required: true,
			},
		],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				default: ['*'],
				description: 'Webhook event types to emit after signature verification',
				options: [
					{
						name: '[All]',
						value: '*',
						description: 'Emit all verified Stellar Tags webhook events',
					},
					{
						name: 'Payment Received',
						value: 'payment.received',
						description: 'Emitted when a payment lands on the tag Stellar account',
					},
					{
						name: 'Payment Request Cancelled',
						value: 'payment_request.cancelled',
						description: 'Emitted when a pending payment request is cancelled',
					},
					{
						name: 'Payment Request Expired',
						value: 'payment_request.expired',
						description: 'Emitted when a pending payment request expires unpaid',
					},
					{
						name: 'Payment Request Paid',
						value: 'payment_request.paid',
						description: 'Emitted when a pending payment request is matched to a payment',
					},
				],
			},
			{
				displayName: 'Allow Legacy Signature',
				name: 'allowLegacySignature',
				type: 'boolean',
				default: false,
				description:
					'Whether to accept the legacy body-only X-Webhook-Signature header when Stellar-Signature is absent',
			},
			{
				displayName: 'Timestamp Tolerance (Seconds)',
				name: 'toleranceSeconds',
				type: 'number',
				typeOptions: {
					minValue: 0,
				},
				default: DEFAULT_TOLERANCE_SECONDS,
				description:
					'Maximum allowed age in seconds for Stellar-Timestamp before rejecting as expired',
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const res = this.getResponseObject();
		const credentials = await this.getCredentials('stellarTagsApi');
		const secret = typeof credentials.webhookSecret === 'string' ? credentials.webhookSecret : '';

		if (!secret) {
			res.status(500).json({
				valid: false,
				reason: 'MISSING_SECRET',
				message: 'Webhook secret is not configured in credentials',
			});
			return { noWebhookResponse: true };
		}

		const req = this.getRequestObject();
		if (
			!Buffer.isBuffer(req.rawBody) &&
			typeof req.rawBody !== 'string' &&
			typeof req.readRawBody === 'function'
		) {
			await req.readRawBody();
		}

		const rawBody = req.rawBody;
		if (!Buffer.isBuffer(rawBody) && typeof rawBody !== 'string') {
			res.status(400).json({
				valid: false,
				reason: 'INVALID_PAYLOAD',
				message: 'Raw request body is unavailable for signature verification',
			});
			return { noWebhookResponse: true };
		}

		const allowLegacy = this.getNodeParameter('allowLegacySignature', false) as boolean;
		const toleranceSeconds = this.getNodeParameter(
			'toleranceSeconds',
			DEFAULT_TOLERANCE_SECONDS,
		) as number;

		if (!Number.isFinite(toleranceSeconds) || toleranceSeconds < 0) {
			res.status(400).json({
				valid: false,
				reason: 'INVALID_OPTIONS',
				message: 'Timestamp tolerance must be a non-negative number',
			});
			return { noWebhookResponse: true };
		}

		const verification = verifyWebhookSignature({
			rawBody,
			headers: this.getHeaderData() as Record<string, string | string[] | undefined>,
			secret,
			toleranceSeconds,
			allowLegacy,
		});

		if (!verification.valid) {
			const statusCode = verification.reason === 'INVALID_PAYLOAD' ? 400 : 401;
			res.status(statusCode).json({
				valid: false,
				reason: verification.reason,
				message: verification.message,
			});
			return { noWebhookResponse: true };
		}

		const subscribedEvents = this.getNodeParameter('events', ['*']) as string[];
		const eventName =
			typeof verification.payload.event === 'string' ? verification.payload.event : '';
		if (!subscribedEvents.includes('*') && (!eventName || !subscribedEvents.includes(eventName))) {
			res.status(200).json({
				received: true,
				ignored: true,
				event: eventName || null,
			});
			return { noWebhookResponse: true };
		}

		return {
			workflowData: [this.helpers.returnJsonArray(verification.payload as IDataObject)],
		};
	}
}
