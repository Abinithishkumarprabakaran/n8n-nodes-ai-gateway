import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class AiGatewayOpenAiApi implements ICredentialType {
	name = 'aiGatewayOpenAiApi';

	displayName = 'AI Gateway: OpenAI API';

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
			description: 'Secret key from the API keys page of the OpenAI platform',
		},
		{
			displayName: 'Organization ID',
			name: 'organizationId',
			type: 'string',
			default: '',
			placeholder: 'e.g. org-abc123',
			description:
				'Only needed when the key belongs to several organizations. Sent as the OpenAI-Organization header.',
		},
		{
			displayName: 'Project ID',
			name: 'projectId',
			type: 'string',
			default: '',
			placeholder: 'e.g. proj_abc123',
			description:
				'Only needed to bill a specific project with a legacy user key. Sent as the OpenAI-Project header.',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://api.openai.com/v1',
			description:
				'Change only for an OpenAI-compatible endpoint you trust: the API key is sent to this URL',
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
