import { describe, expect, it } from 'vitest';
import {
	ANTHROPIC_API_VERSION,
	ANTHROPIC_DEFAULT_MAX_TOKENS,
	AnthropicAdapter,
} from '../../nodes/AiGateway/core/providers/AnthropicAdapter';
import type { AIRequest } from '../../nodes/AiGateway/core/types';
import { anthropicMessage, generateError, httpError, ok, scriptedHttp } from '../helpers/mockHttp';

const request: AIRequest = {
	model: 'claude-test',
	systemPrompt: 'Be brief.',
	userPrompt: 'Hello',
	responseFormat: 'text',
	timeoutMs: 5000,
	maxOutputTokens: 256,
};

describe('AnthropicAdapter', () => {
	it('returns a normalized successful response (test 2)', async () => {
		const { http, requests } = scriptedHttp(
			ok(anthropicMessage('Hi there'), { 'request-id': 'req_a' }),
		);
		const result = await new AnthropicAdapter({ http }).generate(request);

		expect(result.text).toBe('Hi there');
		expect(result.finishReason).toBe('stop');
		expect(result.requestId).toBe('req_a');
		expect(requests[0].url).toBe('https://api.anthropic.com/v1/messages');
		expect(requests[0].headers).toMatchObject({ 'anthropic-version': ANTHROPIC_API_VERSION });
		expect(requests[0].body).toEqual({
			model: 'claude-test',
			max_tokens: 256,
			system: 'Be brief.',
			messages: [{ role: 'user', content: 'Hello' }],
		});
	});

	it('counts cached prompt tokens in the input total (test 13)', async () => {
		const { http } = scriptedHttp(ok(anthropicMessage('x')));
		const result = await new AnthropicAdapter({ http }).generate(request);
		expect(result.usage).toEqual({
			inputTokens: 120,
			outputTokens: 50,
			totalTokens: 170,
			cachedInputTokens: 100,
			reasoningTokens: null,
		});
	});

	it('sends the documented default max_tokens and says so', async () => {
		const { http, requests } = scriptedHttp(ok(anthropicMessage('x')));
		const result = await new AnthropicAdapter({ http }).generate({
			...request,
			maxOutputTokens: undefined,
		});
		expect((requests[0].body as Record<string, unknown>).max_tokens).toBe(
			ANTHROPIC_DEFAULT_MAX_TOKENS,
		);
		expect(result.warnings[0]).toContain(String(ANTHROPIC_DEFAULT_MAX_TOKENS));
	});

	it('maps JSON Schema output to output_config.format', () => {
		const adapter = new AnthropicAdapter({ http: scriptedHttp().http });
		const body = adapter.buildBody({
			...request,
			responseFormat: 'json_schema',
			jsonSchema: { type: 'object' },
		});
		expect(body.output_config).toEqual({
			format: { type: 'json_schema', schema: { type: 'object' } },
		});
	});

	it('declares temperature and top P unsupported', () => {
		const adapter = new AnthropicAdapter({ http: scriptedHttp().http });
		expect(adapter.capabilities.temperature).toBe(false);
		expect(adapter.capabilities.topP).toBe(false);
	});

	it('reports a refusal as a content_filter finish with the explanation', async () => {
		const { http } = scriptedHttp(
			ok(
				anthropicMessage('', {
					content: [],
					stop_reason: 'refusal',
					stop_details: { type: 'refusal', category: 'cyber', explanation: 'Declined' },
				}),
			),
		);
		const result = await new AnthropicAdapter({ http }).generate(request);
		expect(result.finishReason).toBe('content_filter');
		expect(result.refusal).toBe('Declined');
	});

	it('classifies 529 overloaded as provider_unavailable', async () => {
		const { http } = scriptedHttp(
			httpError(
				529,
				{ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
				{ 'request-id': 'req_b' },
			),
		);
		const adapter = new AnthropicAdapter({ http });
		const error = await generateError(adapter, request);
		expect(error).toMatchObject({
			code: 'provider_unavailable',
			providerErrorType: 'overloaded_error',
			requestId: 'req_b',
		});
	});

	it('pages through the model list', async () => {
		const { http, requests } = scriptedHttp(
			ok({
				data: [{ id: 'm1', display_name: 'M1', max_input_tokens: 1000, max_tokens: 100 }],
				has_more: true,
				last_id: 'm1',
			}),
			ok({ data: [{ id: 'm2', display_name: 'M2' }], has_more: false, last_id: 'm2' }),
		);
		const models = await new AnthropicAdapter({ http }).getModels();
		expect(models.map((m) => m.id)).toEqual(['m1', 'm2']);
		expect(models[0]).toMatchObject({ inputTokenLimit: 1000, outputTokenLimit: 100 });
		expect(requests[1].url).toContain('after_id=m1');
	});
});
