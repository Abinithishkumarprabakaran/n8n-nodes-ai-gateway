import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class AiGatewayGroqApi implements ICredentialType {
	name = 'aiGatewayGroqApi';

	displayName = 'AI Gateway: Groq API';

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
			description: 'Secret key from the API keys page of the Groq console',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://api.groq.com/openai/v1',
			description:
				'Change only for a Groq-compatible endpoint you trust: the API key is sent to this URL',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl}}',
			url: '/models',
			method: 'GET',
		},
	};
}
