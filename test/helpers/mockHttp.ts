import type { AIProviderError } from '../../nodes/AiGateway/core/errors/AIProviderError';
import type { AIProvider } from '../../nodes/AiGateway/core/providers/AIProvider';
import type { AIRequest } from '../../nodes/AiGateway/core/types';
import type { HttpClient, HttpRequest, HttpResponse } from '../../nodes/AiGateway/core/http';
import { TransportError } from '../../nodes/AiGateway/core/http';

export type Step = HttpResponse | TransportError | ((request: HttpRequest) => HttpResponse);

/**
 * An HttpClient that answers with scripted steps in order and records every request.
 * Throws when called more often than scripted, so unexpected extra calls fail the test.
 */
export function scriptedHttp(...steps: Step[]): { http: HttpClient; requests: HttpRequest[] } {
	const requests: HttpRequest[] = [];
	let index = 0;
	const http: HttpClient = async (request) => {
		requests.push(request);
		const step = steps[index++];
		if (step === undefined)
			throw new Error(`Unexpected request #${index}: ${request.method} ${request.url}`);
		if (step instanceof TransportError) throw step;
		return typeof step === 'function' ? step(request) : step;
	};
	return { http, requests };
}

export const ok = (body: unknown, headers: Record<string, string> = {}): HttpResponse => ({
	status: 200,
	headers,
	body,
});

export const httpError = (
	status: number,
	body: unknown,
	headers: Record<string, string> = {},
): HttpResponse => ({ status, headers, body });

/** A key-shaped test value built at runtime, so no secret-looking literal is in the source. */
export function fakeKey(prefix: string): string {
	return `${prefix}${'x7'.repeat(14)}`;
}

/* Canned provider responses, shaped like the documented APIs. */

export const openAiChat = (text: string, extra: Record<string, unknown> = {}) => ({
	id: 'chatcmpl-1',
	object: 'chat.completion',
	model: 'gpt-test-2026',
	choices: [
		{
			index: 0,
			message: { role: 'assistant', content: text, refusal: null },
			finish_reason: 'stop',
		},
	],
	usage: {
		prompt_tokens: 12,
		completion_tokens: 30,
		total_tokens: 42,
		prompt_tokens_details: { cached_tokens: 4 },
		completion_tokens_details: { reasoning_tokens: 10 },
	},
	...extra,
});

export const anthropicMessage = (text: string, extra: Record<string, unknown> = {}) => ({
	id: 'msg_1',
	type: 'message',
	role: 'assistant',
	model: 'claude-test',
	content: [
		{ type: 'thinking', thinking: '' },
		{ type: 'text', text },
	],
	stop_reason: 'end_turn',
	usage: {
		input_tokens: 20,
		output_tokens: 50,
		cache_read_input_tokens: 100,
		cache_creation_input_tokens: 0,
	},
	...extra,
});

export const geminiResponse = (text: string, extra: Record<string, unknown> = {}) => ({
	candidates: [
		{
			content: {
				role: 'model',
				parts: [{ text: 'internal reasoning', thought: true }, { text }],
			},
			finishReason: 'STOP',
		},
	],
	usageMetadata: {
		promptTokenCount: 15,
		candidatesTokenCount: 25,
		thoughtsTokenCount: 40,
		totalTokenCount: 80,
	},
	modelVersion: 'gemini-test-001',
	...extra,
});

/** Runs generate() expecting it to fail, and returns the normalized error. */
export async function generateError(
	provider: AIProvider,
	request: AIRequest,
): Promise<AIProviderError> {
	let caught: unknown;
	try {
		await provider.generate(request);
	} catch (error) {
		caught = error;
	}
	if (caught === undefined) throw new Error('expected generate() to fail');
	return provider.normalizeError(caught);
}
