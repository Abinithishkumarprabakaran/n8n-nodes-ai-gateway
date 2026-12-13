import { describe, expect, it } from 'vitest';
import { DeepSeekAdapter } from '../../nodes/AiGateway/core/providers/DeepSeekAdapter';
import { GroqAdapter } from '../../nodes/AiGateway/core/providers/GroqAdapter';
import { createDefaultRegistry } from '../../nodes/AiGateway/core/providers';
import type { AIRequest } from '../../nodes/AiGateway/core/types';
import { generateError, httpError, ok, openAiChat, scriptedHttp } from '../helpers/mockHttp';

const request: AIRequest = {
	model: 'test-model',
	userPrompt: 'Hello',
	responseFormat: 'text',
	timeoutMs: 5000,
	maxOutputTokens: 64,
};

describe('GroqAdapter', () => {
	it('returns a normalized successful response (test 4)', async () => {
		const { http, requests } = scriptedHttp(ok(openAiChat('Fast answer')));
		const result = await new GroqAdapter({ http }).generate(request);
		expect(result.text).toBe('Fast answer');
		expect(requests[0].url).toBe('https://api.groq.com/openai/v1/chat/completions');
		expect(requests[0].body).toMatchObject({ max_completion_tokens: 64 });
	});

	it('classifies 498 (flex capacity) as provider_unavailable', async () => {
		const { http } = scriptedHttp(
			httpError(498, { error: { message: 'Capacity exceeded', type: 'capacity' } }),
		);
		const adapter = new GroqAdapter({ http });
		const error = await generateError(adapter, request);
		expect(error.code).toBe('provider_unavailable');
	});
});

describe('DeepSeekAdapter', () => {
	it('returns a normalized successful response with max_tokens (test 5)', async () => {
		const body = openAiChat('Deep answer', {
			usage: {
				prompt_tokens: 10,
				completion_tokens: 20,
				total_tokens: 30,
				prompt_cache_hit_tokens: 6,
				prompt_cache_miss_tokens: 4,
				completion_tokens_details: { reasoning_tokens: 8 },
			},
		});
		const { http, requests } = scriptedHttp(ok(body));
		const result = await new DeepSeekAdapter({ http }).generate(request);

		expect(result.text).toBe('Deep answer');
		expect(requests[0].url).toBe('https://api.deepseek.com/chat/completions');
		expect(requests[0].body).toMatchObject({ max_tokens: 64 });
		expect(result.usage).toEqual({
			inputTokens: 10,
			outputTokens: 20,
			totalTokens: 30,
			cachedInputTokens: 6,
			reasoningTokens: 8,
		});
	});

	it('does not claim JSON Schema support', () => {
		expect(new DeepSeekAdapter({ http: scriptedHttp().http }).capabilities.responseFormats).toEqual(
			['text', 'json_object'],
		);
	});

	it('classifies 402 insufficient balance as quota_exceeded', async () => {
		const { http } = scriptedHttp(httpError(402, { error: { message: 'Insufficient Balance' } }));
		const adapter = new DeepSeekAdapter({ http });
		const error = await generateError(adapter, request);
		expect(error.code).toBe('quota_exceeded');
	});
});

describe('createDefaultRegistry', () => {
	it('registers exactly the five implemented providers', () => {
		const registry = createDefaultRegistry();
		expect(registry.ids().sort()).toEqual(['anthropic', 'deepseek', 'gemini', 'groq', 'openai']);
		expect(() => registry.create('mistral', { http: scriptedHttp().http })).toThrow(
			/Unknown provider/,
		);
	});
});
