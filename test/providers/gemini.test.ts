import { describe, expect, it } from 'vitest';
import { GeminiAdapter } from '../../nodes/AiGateway/core/providers/GeminiAdapter';
import type { AIRequest } from '../../nodes/AiGateway/core/types';
import { geminiResponse, generateError, httpError, ok, scriptedHttp } from '../helpers/mockHttp';

const request: AIRequest = {
	model: 'models/gemini-test',
	systemPrompt: 'Be brief.',
	userPrompt: 'Hello',
	responseFormat: 'text',
	timeoutMs: 5000,
	temperature: 0.5,
	maxOutputTokens: 200,
};

describe('GeminiAdapter', () => {
	it('returns a normalized successful response without thought parts (test 3)', async () => {
		const { http, requests } = scriptedHttp(ok(geminiResponse('Hi there')));
		const result = await new GeminiAdapter({ http }).generate(request);

		expect(result.text).toBe('Hi there');
		expect(result.finishReason).toBe('stop');
		expect(result.reportedModel).toBe('gemini-test-001');
		expect(requests[0].url).toBe(
			'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent',
		);
		expect(requests[0].body).toEqual({
			contents: [{ role: 'user', parts: [{ text: 'Hello' }] }],
			systemInstruction: { parts: [{ text: 'Be brief.' }] },
			generationConfig: { temperature: 0.5, maxOutputTokens: 200 },
		});
	});

	it('counts thinking tokens as output (test 13)', async () => {
		const { http } = scriptedHttp(ok(geminiResponse('x')));
		const result = await new GeminiAdapter({ http }).generate(request);
		expect(result.usage).toEqual({
			inputTokens: 15,
			outputTokens: 65,
			totalTokens: 80,
			cachedInputTokens: null,
			reasoningTokens: 40,
		});
	});

	it('maps JSON Schema output to responseMimeType and responseJsonSchema', () => {
		const body = new GeminiAdapter({ http: scriptedHttp().http }).buildBody({
			...request,
			responseFormat: 'json_schema',
			jsonSchema: { type: 'object' },
		});
		expect(body.generationConfig).toMatchObject({
			responseMimeType: 'application/json',
			responseJsonSchema: { type: 'object' },
		});
	});

	it('reports a blocked prompt as a refusal, not a crash', async () => {
		const { http } = scriptedHttp(
			ok({ promptFeedback: { blockReason: 'SAFETY' }, usageMetadata: { promptTokenCount: 5 } }),
		);
		const result = await new GeminiAdapter({ http }).generate(request);
		expect(result.finishReason).toBe('content_filter');
		expect(result.refusal).toContain('SAFETY');
		expect(result.text).toBe('');
	});

	it('classifies a 400 API_KEY_INVALID as an authentication failure (test 6)', async () => {
		const { http } = scriptedHttp(
			httpError(400, {
				error: {
					code: 400,
					message: 'API key not valid. Please pass a valid API key.',
					status: 'INVALID_ARGUMENT',
					details: [
						{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' },
					],
				},
			}),
		);
		const adapter = new GeminiAdapter({ http });
		const error = await generateError(adapter, request);
		expect(error.code).toBe('authentication');
	});

	it('rejects a response with neither candidates nor a block reason (test 15)', async () => {
		const { http } = scriptedHttp(ok({ usageMetadata: {} }));
		const adapter = new GeminiAdapter({ http });
		const error = await generateError(adapter, request);
		expect(error.code).toBe('malformed_response');
	});

	it('lists only generateContent models and follows page tokens', async () => {
		const { http, requests } = scriptedHttp(
			ok({
				models: [
					{
						name: 'models/gen-a',
						displayName: 'Gen A',
						supportedGenerationMethods: ['generateContent'],
						inputTokenLimit: 1000,
					},
					{ name: 'models/embed', supportedGenerationMethods: ['embedContent'] },
				],
				nextPageToken: 'p2',
			}),
			ok({ models: [{ name: 'models/gen-b', supportedGenerationMethods: ['generateContent'] }] }),
		);
		const models = await new GeminiAdapter({ http }).getModels();
		expect(models.map((m) => m.id)).toEqual(['gen-a', 'gen-b']);
		expect(requests[1].url).toContain('pageToken=p2');
	});
});
