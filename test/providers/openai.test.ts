import { describe, expect, it } from 'vitest';
import { AIProviderError } from '../../nodes/AiGateway/core/errors/AIProviderError';
import { OpenAIAdapter } from '../../nodes/AiGateway/core/providers/OpenAIAdapter';
import type { AIRequest } from '../../nodes/AiGateway/core/types';
import { fakeKey, httpError, ok, openAiChat, scriptedHttp } from '../helpers/mockHttp';

const request: AIRequest = {
	model: 'gpt-test',
	systemPrompt: 'Be brief.',
	userPrompt: 'Hello',
	responseFormat: 'text',
	timeoutMs: 5000,
};

async function failWith(adapter: OpenAIAdapter): Promise<AIProviderError> {
	try {
		await adapter.generate(request);
	} catch (error) {
		return adapter.normalizeError(error, request.model);
	}
	throw new Error('expected generate() to fail');
}

describe('OpenAIAdapter', () => {
	it('returns a normalized successful response (test 1)', async () => {
		const { http, requests } = scriptedHttp(
			ok(openAiChat('Hi there'), { 'x-request-id': 'req_1' }),
		);
		const adapter = new OpenAIAdapter({ http, extraHeaders: { 'OpenAI-Project': 'proj_1' } });

		const result = await adapter.generate({ ...request, temperature: 0.2, maxOutputTokens: 100 });

		expect(result.text).toBe('Hi there');
		expect(result.finishReason).toBe('stop');
		expect(result.reportedModel).toBe('gpt-test-2026');
		expect(result.requestId).toBe('req_1');
		expect(requests[0].url).toBe('https://api.openai.com/v1/chat/completions');
		expect(requests[0].headers).toMatchObject({ 'OpenAI-Project': 'proj_1' });
		expect(requests[0].body).toEqual({
			model: 'gpt-test',
			messages: [
				{ role: 'system', content: 'Be brief.' },
				{ role: 'user', content: 'Hello' },
			],
			temperature: 0.2,
			max_completion_tokens: 100,
		});
	});

	it('normalizes token usage including cached and reasoning tokens (test 13)', async () => {
		const { http } = scriptedHttp(ok(openAiChat('x')));
		const result = await new OpenAIAdapter({ http }).generate(request);
		expect(result.usage).toEqual({
			inputTokens: 12,
			outputTokens: 30,
			totalTokens: 42,
			cachedInputTokens: 4,
			reasoningTokens: 10,
		});
	});

	it('reports missing usage as null, not zero (test 13)', async () => {
		const { http } = scriptedHttp(ok(openAiChat('x', { usage: undefined })));
		const result = await new OpenAIAdapter({ http }).generate(request);
		expect(result.usage).toEqual({
			inputTokens: null,
			outputTokens: null,
			totalTokens: null,
			cachedInputTokens: null,
			reasoningTokens: null,
		});
	});

	it('maps json_schema to response_format with strict mode', () => {
		const adapter = new OpenAIAdapter({ http: scriptedHttp().http });
		const body = adapter.buildBody({
			...request,
			responseFormat: 'json_schema',
			jsonSchema: { type: 'object' },
			jsonSchemaName: 'answer',
		});
		expect(body.response_format).toEqual({
			type: 'json_schema',
			json_schema: { name: 'answer', schema: { type: 'object' }, strict: true },
		});
	});

	it('classifies a rejected API key and redacts the echoed key (test 6)', async () => {
		const key = fakeKey('sk-proj-');
		const { http } = scriptedHttp(
			httpError(401, {
				error: {
					message: `Incorrect API key provided: ${key}.`,
					type: 'invalid_request_error',
					code: 'invalid_api_key',
				},
			}),
		);
		const error = await failWith(new OpenAIAdapter({ http }));
		expect(error.code).toBe('authentication');
		expect(error.httpStatus).toBe(401);
		expect(error.message).not.toContain(key);
		expect(error.message).toContain('[REDACTED]');
	});

	it('classifies a 429 rate limit and reads Retry-After (test 7)', async () => {
		const { http } = scriptedHttp(
			httpError(
				429,
				{ error: { message: 'Rate limit reached', type: 'requests', code: 'rate_limit_exceeded' } },
				{ 'retry-after': '3' },
			),
		);
		const error = await failWith(new OpenAIAdapter({ http }));
		expect(error.code).toBe('rate_limit');
		expect(error.retryAfterMs).toBe(3000);
	});

	it('treats an exhausted credit balance on 429 as quota, not rate limit', async () => {
		const { http } = scriptedHttp(
			httpError(429, {
				error: {
					message: 'Out of credit',
					type: 'insufficient_quota',
					code: 'credit_balance_exhausted',
				},
			}),
		);
		expect((await failWith(new OpenAIAdapter({ http }))).code).toBe('quota_exceeded');
	});

	it('rejects a response without choices as malformed (test 15)', async () => {
		const { http } = scriptedHttp(ok({ id: 'x', object: 'chat.completion' }));
		const error = await failWith(new OpenAIAdapter({ http }));
		expect(error.code).toBe('malformed_response');
	});

	it('maps an unsupported parameter error from the API', async () => {
		const { http } = scriptedHttp(
			httpError(400, {
				error: {
					message: "Unsupported parameter: 'temperature'",
					type: 'invalid_request_error',
					code: 'unsupported_parameter',
				},
			}),
		);
		expect((await failWith(new OpenAIAdapter({ http }))).code).toBe('unsupported_parameter');
	});

	it('honours a custom base URL', async () => {
		const { http, requests } = scriptedHttp(ok({ data: [{ id: 'b' }, { id: 'a' }] }));
		const models = await new OpenAIAdapter({
			http,
			baseUrl: 'https://proxy.example.com/v1/',
		}).getModels();
		expect(requests[0].url).toBe('https://proxy.example.com/v1/models');
		expect(models.map((m) => m.id)).toEqual(['a', 'b']);
	});

	it('validateCredentials resolves false for a rejected key and throws for outages', async () => {
		const rejected = scriptedHttp(httpError(401, { error: { message: 'bad key' } }));
		expect(await new OpenAIAdapter({ http: rejected.http }).validateCredentials()).toBe(false);

		const down = scriptedHttp(httpError(503, { error: { message: 'overloaded' } }));
		await expect(
			new OpenAIAdapter({ http: down.http }).validateCredentials(),
		).rejects.toMatchObject({
			code: 'provider_unavailable',
		});
	});
});
