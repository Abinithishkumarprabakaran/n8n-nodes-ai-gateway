import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class AiGatewayAnthropicApi implements ICredentialType {
	name = 'aiGatewayAnthropicApi';

	displayName = 'AI Gateway: Anthropic API';

	icon: Icon = { light: 'file:../icons/aiGateway.svg', dark: 'file:../icons/aiGateway.dark.svg' };

	documentationUrl =
		'https://github.com/Abinithishkumarprabakaran/n8n-nodes-ai-gateway#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description: 'Secret key from the API keys page of the Claude Console',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://api.anthropic.com',
			description:
				'Change only for an Anthropic-compatible endpoint you trust: the API key is sent to this URL',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'x-api-key': '={{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl}}',
			url: '/v1/models',
			method: 'GET',
			headers: { 'anthropic-version': '2026-10-21' },
		},
	};
}
