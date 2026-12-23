import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	IN8nHttpFullResponse,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import {
	DEFAULT_BASE_URL,
	DEFAULT_TIMEOUT_MS,
	getPaymentRequestOperation,
	lookupAddressOperation,
	resolveTagOperation,
} from '../shared/api';

interface OptionsCollection {
	baseUrl?: string;
	discoverFederationServer?: boolean;
	ignoreNotFound?: boolean;
	timeoutMs?: number;
}

export class StellarTags implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Stellar Tags',
		name: 'stellarTags',
		icon: {
			light: 'file:stellarTags.svg',
			dark: 'file:stellarTags.dark.svg',
		},
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"]}}',
		description: 'Resolve Stellar tags, look up addresses, and inspect payment requests',
		defaults: {
			name: 'Stellar Tags',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Get Payment Request',
						value: 'getPaymentRequest',
						description: 'Retrieve a payment request by ID',
						action: 'Get a payment request',
					},
					{
						name: 'Lookup Address',
						value: 'lookupAddress',
						description: 'Look up the primary Stellar tag for a Stellar public address',
						action: 'Look up a stellar address',
					},
					{
						name: 'Resolve Tag',
						value: 'resolveTag',
						description: 'Resolve a SEP-0002 Stellar tag (name*domain) to an account ID',
						action: 'Resolve a stellar tag',
					},
				],
				default: 'resolveTag',
			},
			{
				displayName: 'Tag',
				name: 'tag',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'alice*stellar-tags.onrender.com',
				description: 'The SEP-0002 Stellar tag to resolve (name*domain)',
				displayOptions: {
					show: {
						operation: ['resolveTag'],
					},
				},
			},
			{
				displayName: 'Address',
				name: 'address',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
				description: 'The Stellar public key (starting with G) to look up',
				displayOptions: {
					show: {
						operation: ['lookupAddress'],
					},
				},
			},
			{
				displayName: 'Payment Request ID',
				name: 'paymentRequestId',
				type: 'string',
				required: true,
				default: '',
				placeholder: '2c80a413-18d7-5a51-990e-449b21996106',
				description: 'The ID of the Stellar Tags payment request',
				displayOptions: {
					show: {
						operation: ['getPaymentRequest'],
					},
				},
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Base URL',
						name: 'baseUrl',
						type: 'string',
						default: DEFAULT_BASE_URL,
						placeholder: DEFAULT_BASE_URL,
						description: 'Base URL of the Stellar Tags API server (testnet by default)',
					},
					{
						displayName: 'Discover Federation Server via stellar.toml',
						name: 'discoverFederationServer',
						type: 'boolean',
						default: false,
						description:
							'Whether to discover FEDERATION_SERVER from https://&lt;domain&gt;/.well-known/stellar.toml during Resolve Tag instead of using Base URL',
					},
					{
						displayName: 'Ignore Not Found (404)',
						name: 'ignoreNotFound',
						type: 'boolean',
						default: false,
						description:
							'Whether to return { found: false } instead of failing when the server responds with 404',
					},
					{
						displayName: 'Timeout (Ms)',
						name: 'timeoutMs',
						type: 'number',
						typeOptions: {
							minValue: 1,
						},
						default: DEFAULT_TIMEOUT_MS,
						description: 'HTTP request timeout in milliseconds',
					},
				],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const httpRequest = (requestOptions: IHttpRequestOptions): Promise<IN8nHttpFullResponse> =>
			this.helpers.httpRequest(requestOptions) as Promise<IN8nHttpFullResponse>;

		for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
			try {
				const operation = this.getNodeParameter('operation', itemIndex) as string;
				const options = this.getNodeParameter('options', itemIndex, {}) as OptionsCollection;

				let result: IDataObject;
				if (operation === 'resolveTag') {
					const tag = this.getNodeParameter('tag', itemIndex) as string;
					result = await resolveTagOperation(httpRequest, this.getNode(), itemIndex, tag, options);
				} else if (operation === 'lookupAddress') {
					const address = this.getNodeParameter('address', itemIndex) as string;
					result = await lookupAddressOperation(
						httpRequest,
						this.getNode(),
						itemIndex,
						address,
						options,
					);
				} else if (operation === 'getPaymentRequest') {
					const paymentRequestId = this.getNodeParameter('paymentRequestId', itemIndex) as string;
					result = await getPaymentRequestOperation(
						httpRequest,
						this.getNode(),
						itemIndex,
						paymentRequestId,
						options,
					);
				} else {
					throw new NodeOperationError(this.getNode(), `Unsupported operation: ${operation}`, {
						itemIndex,
					});
				}

				returnData.push({
					json: result,
					pairedItem: { item: itemIndex },
				});
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: {
							error: (error as Error).message,
						},
						pairedItem: { item: itemIndex },
					});
					continue;
				}
				if (error instanceof NodeApiError) {
					throw new NodeApiError(this.getNode(), (error.cause ?? {}) as JsonObject, {
						message: error.message,
						description: error.description ?? undefined,
						httpCode: error.httpCode ?? undefined,
						itemIndex,
					});
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex });
			}
		}

		return [returnData];
	}
}
