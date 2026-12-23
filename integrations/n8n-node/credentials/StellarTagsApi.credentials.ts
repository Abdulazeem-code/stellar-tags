import type {
	ICredentialTestRequest,
	ICredentialType,
	Icon,
	INodeProperties,
} from 'n8n-workflow';

export class StellarTagsApi implements ICredentialType {
	name = 'stellarTagsApi';

	displayName = 'Stellar Tags API';

	documentationUrl =
		'https://github.com/Abdulazeem-code/stellar-tags/blob/main/docs/webhook-signature-verification.md';

	icon: Icon = {
		light: 'file:stellarTags.svg',
		dark: 'file:stellarTags.dark.svg',
	};

	properties: INodeProperties[] = [
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://stellar-tags.onrender.com',
			placeholder: 'https://stellar-tags.onrender.com',
			required: true,
			description: 'Base URL of the Stellar Tags API server (testnet by default)',
		},
		{
			displayName: 'Webhook Secret',
			name: 'webhookSecret',
			type: 'string',
			typeOptions: {
				password: true,
			},
			default: '',
			required: true,
			description:
				'Webhook signing secret returned when registering the webhook on Stellar Tags',
		},
	];

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl}}',
			url: '/.well-known/stellar.toml',
			method: 'GET',
		},
	};
}
