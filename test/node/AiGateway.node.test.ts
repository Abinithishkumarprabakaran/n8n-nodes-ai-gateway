import type {
	IExecuteFunctions,
	IHttpRequestOptions,
	IN8nHttpFullResponse,
	INode,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import { AiGateway } from '../../nodes/AiGateway/AiGateway.node';
import { anthropicMessage, fakeKey, openAiChat } from '../helpers/mockHttp';

type Router = (credentialType: string, options: IHttpRequestOptions) => IN8nHttpFullResponse;

interface FakeOptions {
	params: Record<string, unknown>;
	credentials?: Record<string, Record<string, unknown>>;
	router?: Router;
	continueOnFail?: boolean;
}

const node: INode = {
	id: 'node-1',
	name: 'AI Gateway',
	type: '@nithishkumarak/n8n-nodes-llm-gateway.aiGateway',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

const response = (statusCode: number, body: object): IN8nHttpFullResponse => ({
	statusCode,
	headers: {},
	body: body as IN8nHttpFullResponse['body'],
});

/** A minimal IExecuteFunctions: enough of the surface the node uses, nothing more. */
function fakeContext({ params, credentials = {}, router, continueOnFail = false }: FakeOptions) {
	const calls: Array<{ credentialType: string; options: IHttpRequestOptions }> = [];
	const staticData = {};
	const context = {
		getInputData: () => [{ json: {} }],
		getNode: () => node,
		continueOnFail: () => continueOnFail,
		getWorkflowStaticData: () => staticData,
		getNodeParameter: (
			name: string,
			_item: number,
			fallback?: unknown,
			options?: { extractValue?: boolean },
		) => {
			const value = name
				.split('.')
				.reduce<unknown>(
					(current, key) => (current as Record<string, unknown> | undefined)?.[key],
					params,
				);
			if (value === undefined) {
				if (fallback === undefined) throw new Error(`Missing parameter ${name}`);
				return fallback;
			}
			if (options?.extractValue && value && typeof value === 'object' && 'value' in value) {
				return (value as { value: unknown }).value;
			}
			return value;
		},
		getCredentials: async (type: string) => {
			const found = credentials[type];
			if (!found)
				throw new Error(`Node "AI Gateway" does not have any credentials set for "${type}"`);
			return found;
		},
		helpers: {
			httpRequestWithAuthentication: async (
				credentialType: string,
				options: IHttpRequestOptions,
			) => {
				calls.push({ credentialType, options });
				if (!router) throw new Error('No HTTP router configured');
				return router(credentialType, options);
			},
		},
	};
	return { context: context as unknown as IExecuteFunctions, calls };
}

const openAiKey = fakeKey('sk-proj-');
const anthropicKey = fakeKey('sk-ant-api03-');
const CREDENTIALS = {
	aiGatewayOpenAiApi: {
		apiKey: openAiKey,
		baseUrl: 'https://api.openai.com/v1',
		organizationId: 'org-test',
		projectId: '',
	},
	aiGatewayAnthropicApi: { apiKey: anthropicKey, baseUrl: 'https://api.anthropic.com' },
};

const run = async (context: IExecuteFunctions) => await new AiGateway().execute.call(context);

describe('AiGateway node', () => {
	it('Text > Generate returns the normalized result', async () => {
		const { context, calls } = fakeContext({
			params: {
				resource: 'text',
				operation: 'generate',
				provider: 'openai',
				model: { __rl: true, mode: 'list', value: 'gpt-test' },
				systemPrompt: '',
				prompt: 'Hello',
				options: { maxOutputTokens: 50 },
				resilience: {},
			},
			credentials: CREDENTIALS,
			router: () => response(200, openAiChat('Hi from OpenAI')),
		});

		const [[item]] = await run(context);

		expect(item.pairedItem).toEqual({ item: 0 });
		expect(item.json).toMatchObject({
			success: true,
			provider: 'openai',
			model: 'gpt-test',
			response: { text: 'Hi from OpenAI', finishReason: 'stop' },
			usage: {
				inputTokens: 12,
				outputTokens: 30,
				estimatedCost: null,
				basis: 'no_pricing_configured',
			},
			routing: { strategy: 'direct', attempts: 1, fallbackUsed: false },
		});
		expect(calls[0].credentialType).toBe('aiGatewayOpenAiApi');
		expect(calls[0].options.url).toBe('https://api.openai.com/v1/chat/completions');
		expect(calls[0].options.headers).toMatchObject({ 'OpenAI-Organization': 'org-test' });
		// n8n adds the key from the credential; the node never puts it in the request itself.
		expect(JSON.stringify(calls[0].options)).not.toContain(openAiKey);
		expect(JSON.stringify(item.json)).not.toContain(openAiKey);
	});

	it('Text > Route falls back from Anthropic to OpenAI', async () => {
		const { context } = fakeContext({
			params: {
				resource: 'text',
				operation: 'route',
				provider: ['anthropic', 'openai'],
				routingStrategy: 'priority',
				candidates: {
					candidate: [
						{ provider: 'anthropic', model: 'claude-test', priority: 1 },
						{ provider: 'openai', model: 'gpt-test', priority: 2 },
					],
				},
				prompt: 'Hello',
				options: { maxOutputTokens: 50 },
				resilience: { maxRetries: 1, initialBackoffMs: 0 },
				constraints: {},
			},
			credentials: CREDENTIALS,
			router: (credentialType) =>
				credentialType === 'aiGatewayAnthropicApi'
					? response(529, {
							type: 'error',
							error: { type: 'overloaded_error', message: 'Overloaded' },
						})
					: response(200, openAiChat('Fallback answer')),
		});

		const [[item]] = await run(context);

		expect(item.json).toMatchObject({
			provider: 'openai',
			response: { text: 'Fallback answer' },
			routing: {
				attempts: 3,
				retries: 1,
				fallbackUsed: true,
				originalProvider: 'anthropic',
				finalProvider: 'openai',
			},
		});
	});

	it('redacts a configured key echoed by a failed attempt from a successful result', async () => {
		// A proxy key with no recognizable prefix: only the configured-secret redaction catches it.
		const proxyKey = fakeKey('px-');
		const { context } = fakeContext({
			params: {
				resource: 'text',
				operation: 'route',
				provider: ['anthropic', 'openai'],
				routingStrategy: 'priority',
				candidates: {
					candidate: [
						{ provider: 'anthropic', model: 'claude-test', priority: 1 },
						{ provider: 'openai', model: 'gpt-test', priority: 2 },
					],
				},
				prompt: 'Hello',
				options: {},
				resilience: { maxRetries: 0 },
				constraints: {},
			},
			credentials: {
				...CREDENTIALS,
				aiGatewayAnthropicApi: { apiKey: proxyKey, baseUrl: 'https://proxy.example' },
			},
			router: (credentialType) =>
				credentialType === 'aiGatewayAnthropicApi'
					? response(503, {
							type: 'error',
							error: { type: 'api_error', message: `upstream rejected ${proxyKey}` },
						})
					: response(200, openAiChat('Fallback answer')),
		});

		const [[item]] = await run(context);

		expect(item.json).toMatchObject({ provider: 'openai', routing: { fallbackUsed: true } });
		expect(JSON.stringify(item.json)).not.toContain(proxyKey);
		expect(JSON.stringify(item.json)).toContain('[REDACTED]');
	});

	it('rejects candidates whose provider is not selected', async () => {
		const { context } = fakeContext({
			params: {
				resource: 'text',
				operation: 'route',
				provider: ['openai'],
				routingStrategy: 'priority',
				candidates: { candidate: [{ provider: 'anthropic', model: 'claude-test', priority: 1 }] },
				prompt: 'Hello',
				options: {},
				resilience: {},
				constraints: {},
			},
			credentials: CREDENTIALS,
		});
		await expect(run(context)).rejects.toThrow(NodeOperationError);
		await expect(run(context)).rejects.toThrow(/not selected under 'Providers'/);
	});

	it('names the credential to add when it is missing (test 12)', async () => {
		const { context, calls } = fakeContext({
			params: {
				resource: 'text',
				operation: 'generate',
				provider: 'anthropic',
				model: { __rl: true, mode: 'id', value: 'claude-test' },
				prompt: 'Hello',
				options: {},
				resilience: {},
			},
			credentials: {},
		});
		const error = await run(context).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect((error as Error).message).toMatch(/AI Gateway: Anthropic API/);
		expect(calls).toHaveLength(0);
	});

	it('throws a NodeApiError without the echoed API key (test 6)', async () => {
		const { context } = fakeContext({
			params: {
				resource: 'text',
				operation: 'generate',
				provider: 'openai',
				model: { __rl: true, mode: 'id', value: 'gpt-test' },
				prompt: 'Hello',
				options: {},
				resilience: {},
			},
			credentials: CREDENTIALS,
			router: () =>
				response(401, {
					error: { message: `Incorrect API key provided: ${openAiKey}`, code: 'invalid_api_key' },
				}),
		});
		const error = await run(context).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(NodeApiError);
		expect((error as NodeApiError).httpCode).toBe('401');
		expect(JSON.stringify(error)).not.toContain(openAiKey);
		expect((error as Error).message).not.toContain(openAiKey);
	});

	it('emits a failure item with Continue On Fail', async () => {
		const { context } = fakeContext({
			params: {
				resource: 'text',
				operation: 'generate',
				provider: 'anthropic',
				model: { __rl: true, mode: 'id', value: 'claude-test' },
				prompt: 'Hello',
				options: { temperature: 0.3 },
				resilience: { maxRetries: 0 },
			},
			credentials: CREDENTIALS,
			continueOnFail: true,
			router: () =>
				response(429, {
					type: 'error',
					error: { type: 'rate_limit_error', message: `limit for ${anthropicKey}` },
				}),
		});

		const [[item]] = await run(context);

		expect(item.json).toMatchObject({
			success: false,
			error: { code: 'rate_limit', httpStatus: 429, provider: 'anthropic' },
			routing: { attempts: 1 },
		});
		expect(JSON.stringify(item.json)).not.toContain(anthropicKey);
	});

	it('parses JSON Schema output into structuredOutput', async () => {
		const { context, calls } = fakeContext({
			params: {
				resource: 'text',
				operation: 'generate',
				provider: 'anthropic',
				model: { __rl: true, mode: 'id', value: 'claude-test' },
				prompt: 'Classify',
				options: {
					responseFormat: 'json_schema',
					jsonSchema: '{"type":"object"}',
					maxOutputTokens: 100,
				},
				resilience: {},
			},
			credentials: CREDENTIALS,
			router: () => response(200, anthropicMessage('{"label":"spam"}')),
		});
		const [[item]] = await run(context);
		expect((item.json.response as Record<string, unknown>).structuredOutput).toEqual({
			label: 'spam',
		});
		expect(calls[0].options.body).toMatchObject({
			output_config: { format: { type: 'json_schema' } },
		});
	});

	it('rejects a JSON Schema option that is not valid JSON', async () => {
		const { context } = fakeContext({
			params: {
				resource: 'text',
				operation: 'generate',
				provider: 'openai',
				model: { __rl: true, mode: 'id', value: 'gpt-test' },
				prompt: 'Classify',
				options: { responseFormat: 'json_schema', jsonSchema: '{not json' },
				resilience: {},
			},
			credentials: CREDENTIALS,
		});
		await expect(run(context)).rejects.toThrow(/JSON Schema/);
	});

	it('Provider > Check Health reports each provider without throwing', async () => {
		const { context } = fakeContext({
			params: {
				resource: 'provider',
				operation: 'checkHealth',
				provider: ['openai', 'anthropic', 'gemini'],
				timeout: 5000,
			},
			credentials: CREDENTIALS,
			router: (credentialType) =>
				credentialType === 'aiGatewayOpenAiApi'
					? response(200, { data: [{ id: 'a' }, { id: 'b' }] })
					: response(401, {
							type: 'error',
							error: { type: 'authentication_error', message: 'invalid x-api-key' },
						}),
		});

		const [items] = await run(context);

		expect(items.map((i) => [i.json.provider, i.json.status, i.json.modelCount])).toEqual([
			['openai', 'healthy', 2],
			['anthropic', 'auth_failed', null],
			['gemini', 'not_configured', null],
		]);
	});

	it('Model > Get Many returns one item per model up to the limit', async () => {
		const { context } = fakeContext({
			params: {
				resource: 'model',
				operation: 'getAll',
				provider: 'openai',
				returnAll: false,
				limit: 2,
			},
			credentials: CREDENTIALS,
			router: () => response(200, { data: [{ id: 'c' }, { id: 'a' }, { id: 'b' }] }),
		});
		const [items] = await run(context);
		expect(items.map((i) => i.json.id)).toEqual(['a', 'b']);
		expect(items[0].json.provider).toBe('openai');
	});
});
