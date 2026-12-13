import type { INodeProperties } from 'n8n-workflow';
import { PROVIDER_OPTIONS } from './shared';

export const providerOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['provider'] } },
		options: [
			{
				name: 'Check Health',
				value: 'checkHealth',
				description:
					'Check connectivity, API key validity and response time with a model-list call that uses no tokens',
				action: 'Check provider health',
			},
		],
		default: 'checkHealth',
	},
];

export const providerFields: INodeProperties[] = [
	{
		displayName: 'Providers',
		name: 'provider',
		type: 'multiOptions',
		options: PROVIDER_OPTIONS,
		default: [],
		required: true,
		description:
			'Providers to check, one output item each. Select a credential for each one below.',
		displayOptions: { show: { resource: ['provider'], operation: ['checkHealth'] } },
	},
	{
		displayName: 'Timeout (Ms)',
		name: 'timeout',
		type: 'number',
		typeOptions: { minValue: 1000 },
		default: 15000,
		description: 'How long to wait for each provider before reporting it unreachable',
		displayOptions: { show: { resource: ['provider'], operation: ['checkHealth'] } },
	},
];
