import type { INodeProperties } from 'n8n-workflow';
import { DEFAULT_TIMEOUT_MS, PROVIDER_OPTIONS } from './shared';

const showFor = (operation: string[]) => ({ show: { resource: ['text'], operation } });

export const textOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['text'] } },
		options: [
			{
				name: 'Generate',
				value: 'generate',
				description: 'Generate a response with one provider and model, retrying transient errors',
				action: 'Generate text',
			},
			{
				name: 'Route',
				value: 'route',
				description:
					'Generate a response with a routing strategy across several providers, with automatic fallback',
				action: 'Route text generation',
			},
		],
		default: 'generate',
	},
];

const modelLocator: INodeProperties = {
	displayName: 'Model',
	name: 'model',
	type: 'resourceLocator',
	default: { mode: 'list', value: '' },
	required: true,
	description: 'The model to use, as the provider names it',
	displayOptions: showFor(['generate']),
	modes: [
		{
			displayName: 'From List',
			name: 'list',
			type: 'list',
			typeOptions: { searchListMethod: 'searchModels', searchable: true },
		},
		{
			displayName: 'ID',
			name: 'id',
			type: 'string',
			placeholder: 'e.g. a model ID from the provider',
		},
	],
};

export const textFields: INodeProperties[] = [
	/* ---------------------------- Generate ---------------------------- */
	{
		displayName: 'Provider',
		name: 'provider',
		type: 'options',
		options: PROVIDER_OPTIONS,
		default: 'openai',
		required: true,
		description: 'The AI provider to send the request to',
		displayOptions: showFor(['generate']),
	},
	modelLocator,

	/* ----------------------------- Route ------------------------------ */
	{
		displayName: 'Providers',
		name: 'provider',
		type: 'multiOptions',
		options: PROVIDER_OPTIONS,
		default: [],
		required: true,
		description:
			'Providers this node may route to. Select a credential for each one below. Every candidate must use one of these providers.',
		displayOptions: showFor(['route']),
	},
	{
		displayName: 'Routing Strategy',
		name: 'routingStrategy',
		type: 'options',
		noDataExpression: true,
		options: [
			{
				name: 'Lowest Estimated Cost',
				value: 'lowestCost',
				description:
					"Cheapest worst-case cost first, using the prices under 'Model Pricing'. Needs 'Maximum Output Tokens'.",
			},
			{
				name: 'Manual',
				value: 'manual',
				description: "Use the candidate named in 'Route To', often set with an expression",
			},
			{
				name: 'Priority',
				value: 'priority',
				description: 'Lowest priority number first; ties keep the order of the candidates',
			},
			{
				name: 'Round Robin',
				value: 'roundRobin',
				description:
					'Start with the next candidate in priority order for each item. The position persists between production executions.',
			},
			{
				name: 'Single Provider',
				value: 'singleProvider',
				description: 'Use only the candidates of one provider, in priority order',
			},
		],
		default: 'priority',
		description: 'How the first candidate is chosen. Fallback then follows the resulting order.',
		displayOptions: showFor(['route']),
	},
	{
		displayName: 'Candidates',
		name: 'candidates',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true, sortable: true },
		placeholder: 'Add Candidate',
		default: {},
		required: true,
		description: 'The provider and model combinations to route between',
		displayOptions: showFor(['route']),
		options: [
			{
				displayName: 'Candidate',
				name: 'candidate',
				values: [
					{
						displayName: 'Provider',
						name: 'provider',
						type: 'options',
						options: PROVIDER_OPTIONS,
						default: 'openai',
						description: "Must also be selected under 'Providers'",
					},
					{
						displayName: 'Model',
						name: 'model',
						type: 'string',
						default: '',
						placeholder: 'e.g. a model ID from the provider',
						description:
							"Model ID exactly as the provider names it. Use the 'Model > Get Many' operation to list the IDs your key can use.",
					},
					{
						displayName: 'Priority',
						name: 'priority',
						type: 'number',
						default: 1,
						description: 'Lower numbers are tried first. Equal numbers keep the order above.',
					},
				],
			},
		],
	},
	{
		displayName: 'Target Provider',
		name: 'targetProvider',
		type: 'options',
		options: PROVIDER_OPTIONS,
		default: 'openai',
		description: 'Only candidates of this provider are used',
		displayOptions: {
			show: { resource: ['text'], operation: ['route'], routingStrategy: ['singleProvider'] },
		},
	},
	{
		displayName: 'Route To',
		name: 'manualTarget',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. anthropic or anthropic:model-ID',
		description:
			'A provider ID (openai, anthropic, gemini, groq, deepseek), optionally followed by a colon and a candidate model ID',
		displayOptions: {
			show: { resource: ['text'], operation: ['route'], routingStrategy: ['manual'] },
		},
	},

	/* --------------------------- Messages ----------------------------- */
	{
		displayName: 'System Prompt',
		name: 'systemPrompt',
		type: 'string',
		typeOptions: { rows: 3 },
		default: '',
		description: 'Instructions that set the behavior of the model. Leave empty for none.',
		displayOptions: showFor(['generate', 'route']),
	},
	{
		displayName: 'Prompt',
		name: 'prompt',
		type: 'string',
		typeOptions: { rows: 5 },
		default: '',
		required: true,
		description: 'The user message to send',
		displayOptions: showFor(['generate', 'route']),
	},

	/* ---------------------------- Options ----------------------------- */
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: showFor(['generate', 'route']),
		options: [
			{
				displayName: 'Include Raw Response',
				name: 'includeRawResponse',
				type: 'boolean',
				default: false,
				description: "Whether to add the provider's unmodified response body to the output",
			},
			{
				displayName: 'JSON Schema',
				name: 'jsonSchema',
				type: 'json',
				default:
					'{\n  "type": "object",\n  "properties": {},\n  "required": [],\n  "additionalProperties": false\n}',
				description:
					"JSON Schema the response must follow. Used when 'Response Format' is 'JSON Schema'.",
			},
			{
				displayName: 'JSON Schema Name',
				name: 'jsonSchemaName',
				type: 'string',
				default: 'response',
				description:
					'Name sent with the schema to providers that ask for one (letters, digits, _ and -)',
			},
			{
				displayName: 'Maximum Output Tokens',
				name: 'maxOutputTokens',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 1024,
				description:
					'Upper limit on generated tokens, including reasoning tokens. Anthropic requires a value; 4096 is sent when this is not set.',
			},
			{
				displayName: 'Model Pricing',
				name: 'pricing',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				placeholder: 'Add Price',
				default: {},
				description:
					"Your prices for cost estimates, cost routing and the cost cap. The package ships no prices: copy them from each provider's pricing page.",
				options: [
					{
						displayName: 'Price',
						name: 'price',
						values: [
							{
								displayName: 'Cached Input Price per 1M Tokens',
								name: 'cachedInputPerMillion',
								type: 'number',
								typeOptions: { minValue: 0, numberPrecision: 6 },
								default: 0,
								description:
									'Price for prompt tokens served from cache. 0 prices them at the input price.',
							},
							{
								displayName: 'Currency',
								name: 'currency',
								type: 'string',
								default: 'USD',
								description: 'Label copied into the output; no conversion is done',
							},
							{
								displayName: 'Input Price per 1M Tokens',
								name: 'inputPerMillion',
								type: 'number',
								typeOptions: { minValue: 0, numberPrecision: 6 },
								default: 0,
							},
							{
								displayName: 'Model',
								name: 'model',
								type: 'string',
								default: '*',
								description: 'Model ID, or * for every model of the provider without its own row',
							},
							{
								displayName: 'Output Price per 1M Tokens',
								name: 'outputPerMillion',
								type: 'number',
								typeOptions: { minValue: 0, numberPrecision: 6 },
								default: 0,
							},
							{
								displayName: 'Provider',
								name: 'provider',
								type: 'options',
								options: PROVIDER_OPTIONS,
								default: 'openai',
							},
						],
					},
				],
			},
			{
				displayName: 'Response Format',
				name: 'responseFormat',
				type: 'options',
				options: [
					{
						name: 'JSON Object',
						value: 'json_object',
						description:
							'Any valid JSON. Mention JSON in the prompt; some providers require it. Not available on Anthropic.',
					},
					{
						name: 'JSON Schema',
						value: 'json_schema',
						description: "JSON matching 'JSON Schema'. Not available on DeepSeek.",
					},
					{ name: 'Text', value: 'text' },
				],
				default: 'text',
				description: 'JSON output is parsed into response.structuredOutput',
			},
			{
				displayName: 'Strict Schema',
				name: 'jsonSchemaStrict',
				type: 'boolean',
				default: true,
				description:
					'Whether to ask OpenAI and Groq for strict schema adherence. Strict mode needs every property listed in "required" and "additionalProperties": false.',
			},
			{
				displayName: 'Temperature',
				name: 'temperature',
				type: 'number',
				typeOptions: { minValue: 0, maxValue: 2, numberPrecision: 2 },
				default: 1,
				description:
					"Sampling temperature. Not accepted by Anthropic; see 'Unsupported Parameters'.",
			},
			{
				displayName: 'Timeout (Ms)',
				name: 'timeout',
				type: 'number',
				typeOptions: { minValue: 1000 },
				default: DEFAULT_TIMEOUT_MS,
				description: 'How long to wait for each provider call before treating it as timed out',
			},
			{
				displayName: 'Top P',
				name: 'topP',
				type: 'number',
				typeOptions: { minValue: 0, maxValue: 1, numberPrecision: 2 },
				default: 1,
				description: "Nucleus sampling. Not accepted by Anthropic; see 'Unsupported Parameters'.",
			},
			{
				displayName: 'Unsupported Parameters',
				name: 'unsupportedParameters',
				type: 'options',
				options: [
					{
						name: 'Drop and Warn',
						value: 'drop',
						description: 'Send the request without them and list them in the output warnings',
					},
					{
						name: 'Stop With an Error',
						value: 'error',
						description: 'Fail before calling a provider that does not accept them',
					},
				],
				default: 'drop',
				description:
					'What to do when the chosen provider does not accept Temperature, Top P or the Response Format',
			},
		],
	},

	/* ----------------------- Retry and fallback ----------------------- */
	{
		displayName: 'Retry and Fallback',
		name: 'resilience',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: showFor(['generate', 'route']),
		options: [
			{
				displayName: 'Enable Fallback',
				name: 'enableFallback',
				type: 'boolean',
				default: true,
				description:
					"Whether to try the next candidate when a candidate fails with one of the 'Fall Back On' errors",
				displayOptions: { show: { '/operation': ['route'] } },
			},
			{
				displayName: 'Fall Back On',
				name: 'fallbackOn',
				type: 'multiOptions',
				options: [
					{ name: 'Authentication Failed', value: 'authentication' },
					{ name: 'Context Length Exceeded', value: 'context_length' },
					{ name: 'Invalid JSON Output', value: 'malformed_response' },
					{ name: 'Model Not Available', value: 'unsupported_model' },
					{ name: 'Network Failure', value: 'network' },
					{ name: 'Permission Denied', value: 'permission_denied' },
					{ name: 'Provider Unavailable (5xx)', value: 'provider_unavailable' },
					{ name: 'Quota or Credit Exhausted', value: 'quota_exceeded' },
					{ name: 'Rate Limited', value: 'rate_limit' },
					{ name: 'Unsupported Parameter', value: 'unsupported_parameter' },
				],
				default: ['network', 'provider_unavailable', 'quota_exceeded', 'rate_limit'],
				description:
					"Errors after which the next candidate is tried. Invalid requests never fall back. Timeouts follow 'On Timeout'.",
				displayOptions: { show: { '/operation': ['route'] } },
			},
			{
				displayName: 'Initial Backoff (Ms)',
				name: 'initialBackoffMs',
				type: 'number',
				typeOptions: { minValue: 0 },
				default: 1000,
				description:
					'Wait before the first retry. Each further retry doubles it, up to the maximum.',
			},
			{
				displayName: 'Jitter',
				name: 'jitter',
				type: 'boolean',
				default: true,
				description:
					'Whether to randomize each wait between 50% and 100% so parallel executions do not retry in step',
			},
			{
				displayName: 'Max Backoff (Ms)',
				name: 'maxBackoffMs',
				type: 'number',
				typeOptions: { minValue: 0, maxValue: 300000 },
				default: 30000,
				description:
					'Longest wait between retries. If a provider asks to wait longer (Retry-After), the gateway stops retrying it.',
			},
			{
				displayName: 'Max Retries per Candidate',
				name: 'maxRetries',
				type: 'number',
				typeOptions: { minValue: 0, maxValue: 10 },
				default: 2,
				description:
					'Retries after the first attempt, only for rate limits, 5xx errors and network failures',
			},
			{
				displayName: 'Max Total Attempts',
				name: 'maxTotalAttempts',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 50 },
				default: 10,
				description: 'Hard limit on provider calls per item across all candidates and retries',
				displayOptions: { show: { '/operation': ['route'] } },
			},
			{
				displayName: 'On Timeout',
				name: 'timeoutHandling',
				type: 'options',
				options: [
					{
						name: 'Retry Then Try Next Candidate',
						value: 'retry',
						description:
							'Treat a timeout like a transient error. The provider may bill each timed-out call.',
					},
					{
						name: 'Stop',
						value: 'fail',
						description: 'Do not retry or fall back after a timeout',
					},
					{
						name: 'Try Next Candidate',
						value: 'fallback',
						description: 'Do not repeat the call on the same provider, but try the next candidate',
					},
				],
				default: 'fallback',
				description:
					'A timed-out call may still complete and be billed by the provider, so repeating it can cost twice',
				displayOptions: { show: { '/operation': ['route'] } },
			},
			{
				displayName: 'On Timeout',
				name: 'timeoutHandling',
				type: 'options',
				options: [
					{
						name: 'Retry',
						value: 'retry',
						description:
							'Treat a timeout like a transient error. The provider may bill each timed-out call.',
					},
					{ name: 'Stop', value: 'fail', description: 'Do not retry after a timeout' },
				],
				default: 'fail',
				description:
					'A timed-out call may still complete and be billed by the provider, so repeating it can cost twice',
				displayOptions: { show: { '/operation': ['generate'] } },
			},
		],
	},

	/* ----------------------- Routing constraints ---------------------- */
	{
		displayName: 'Routing Constraints',
		name: 'constraints',
		type: 'collection',
		placeholder: 'Add Constraint',
		default: {},
		displayOptions: showFor(['route']),
		options: [
			{
				displayName: 'Max Estimated Cost',
				name: 'maxEstimatedCost',
				type: 'number',
				typeOptions: { minValue: 0, numberPrecision: 6 },
				default: 0.01,
				description:
					"Skip candidates whose worst-case cost (estimated prompt plus 'Maximum Output Tokens', at 'Model Pricing' prices) is higher. Candidates without a price are skipped.",
			},
			{
				displayName: 'Max Latency (Ms)',
				name: 'maxLatencyMs',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 10000,
				description:
					'Skip candidates whose average latency, measured from earlier production executions of this node, is higher. Candidates not yet measured are kept.',
			},
		],
	},
];
