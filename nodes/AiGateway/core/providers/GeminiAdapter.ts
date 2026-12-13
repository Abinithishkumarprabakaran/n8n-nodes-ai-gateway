import { malformed } from '../errors/ErrorNormalizer';
import { joinUrl } from '../http';
import type {
	AIRequest,
	FinishReason,
	ModelInfo,
	ProviderCapabilities,
	ProviderGenerateResult,
} from '../types';
import type { ProviderConfig } from './AIProvider';
import {
	asArray,
	asCount,
	asOptionalString,
	asRecord,
	BaseAdapter,
	DEFAULT_READ_TIMEOUT_MS,
	MAX_MODEL_PAGES,
	sumCounts,
} from './BaseAdapter';

export const GEMINI_DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

const FINISH_REASONS: Record<string, FinishReason> = {
	STOP: 'stop',
	MAX_TOKENS: 'length',
	SAFETY: 'content_filter',
	RECITATION: 'content_filter',
	BLOCKLIST: 'content_filter',
	PROHIBITED_CONTENT: 'content_filter',
	SPII: 'content_filter',
	IMAGE_SAFETY: 'content_filter',
	MALFORMED_FUNCTION_CALL: 'tool_calls',
	UNEXPECTED_TOOL_CALL: 'tool_calls',
	TOO_MANY_TOOL_CALLS: 'tool_calls',
};

/** Gemini API `generateContent` and `models.list`. */
export class GeminiAdapter extends BaseAdapter {
	readonly id = 'gemini';
	readonly displayName = 'Google Gemini';
	readonly capabilities: ProviderCapabilities = {
		temperature: true,
		topP: true,
		responseFormats: ['text', 'json_object', 'json_schema'],
	};

	constructor(config: ProviderConfig) {
		super(config, GEMINI_DEFAULT_BASE_URL);
	}

	/** The request body. Exposed for tests that check parameter mapping. */
	buildBody(request: AIRequest): Record<string, unknown> {
		const generationConfig: Record<string, unknown> = {};
		if (request.temperature !== undefined) generationConfig.temperature = request.temperature;
		if (request.topP !== undefined) generationConfig.topP = request.topP;
		if (request.maxOutputTokens !== undefined) {
			generationConfig.maxOutputTokens = request.maxOutputTokens;
		}
		if (request.responseFormat !== 'text') generationConfig.responseMimeType = 'application/json';
		if (request.responseFormat === 'json_schema') {
			generationConfig.responseJsonSchema = request.jsonSchema ?? {};
		}

		const body: Record<string, unknown> = {
			contents: [{ role: 'user', parts: [{ text: request.userPrompt }] }],
		};
		if (request.systemPrompt) {
			body.systemInstruction = { parts: [{ text: request.systemPrompt }] };
		}
		if (Object.keys(generationConfig).length > 0) body.generationConfig = generationConfig;
		return body;
	}

	async generate(request: AIRequest): Promise<ProviderGenerateResult> {
		const model = request.model.replace(/^models\//, '');
		const response = await this.send(
			{
				method: 'POST',
				url: joinUrl(this.baseUrl, `/models/${encodeURIComponent(model)}:generateContent`),
				headers: { 'content-type': 'application/json' },
				body: this.buildBody(request),
				timeoutMs: request.timeoutMs,
			},
			request.model,
		);

		const body = asRecord(response.body);
		if (!body) throw malformed(this.id, request.model, 'the response is not a JSON object');

		const usageMetadata = asRecord(body.usageMetadata);
		const candidatesTokens = asCount(usageMetadata?.candidatesTokenCount);
		const thoughtsTokens = asCount(usageMetadata?.thoughtsTokenCount);
		const inputTokens = asCount(usageMetadata?.promptTokenCount);
		// Thinking tokens are billed as output but reported separately from candidates.
		const outputTokens = sumCounts(candidatesTokens, thoughtsTokens);
		const usage = {
			inputTokens,
			outputTokens,
			totalTokens: asCount(usageMetadata?.totalTokenCount) ?? sumCounts(inputTokens, outputTokens),
			cachedInputTokens: asCount(usageMetadata?.cachedContentTokenCount),
			reasoningTokens: thoughtsTokens,
		};
		const reportedModel = asOptionalString(body.modelVersion);

		const candidates = asArray(body.candidates);
		const blockReason = asOptionalString(asRecord(body.promptFeedback)?.blockReason);
		if (!candidates || candidates.length === 0) {
			if (!blockReason) throw malformed(this.id, request.model, 'no candidates in the response');
			// The prompt was blocked: a valid answer with no text, reported as a refusal.
			return {
				text: '',
				refusal: `The prompt was blocked (${blockReason})`,
				finishReason: 'content_filter',
				rawFinishReason: blockReason,
				reportedModel,
				usage,
				requestId: null,
				warnings: [],
				raw: body,
			};
		}

		const candidate = asRecord(candidates[0]);
		const parts = asArray(asRecord(candidate?.content)?.parts) ?? [];
		const text = parts
			.map((part) => asRecord(part))
			.filter((part) => part?.thought !== true)
			.map((part) => asOptionalString(part?.text) ?? '')
			.join('');

		const rawFinishReason = asOptionalString(candidate?.finishReason);
		const finishReason = rawFinishReason ? (FINISH_REASONS[rawFinishReason] ?? 'other') : 'other';
		return {
			text,
			refusal:
				finishReason === 'content_filter'
					? `The response was stopped by the provider (${rawFinishReason ?? 'unknown'})`
					: null,
			finishReason,
			rawFinishReason,
			reportedModel,
			usage,
			requestId: null,
			warnings: [],
			raw: body,
		};
	}

	async getModels(timeoutMs = DEFAULT_READ_TIMEOUT_MS): Promise<ModelInfo[]> {
		const models: ModelInfo[] = [];
		let pageToken: string | null = null;
		for (let page = 0; page < MAX_MODEL_PAGES; page++) {
			const query: string = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
			const response = await this.send({
				method: 'GET',
				url: joinUrl(this.baseUrl, `/models?pageSize=1000${query}`),
				timeoutMs,
			});
			const body = asRecord(response.body);
			const list = asArray(body?.models);
			if (!body || !list) throw malformed(this.id, '', 'no models array in the model list');
			for (const entry of list) {
				const model = asRecord(entry);
				const name = asOptionalString(model?.name);
				if (!model || !name) continue;
				const methods = asArray(model.supportedGenerationMethods) ?? [];
				if (!methods.includes('generateContent')) continue;
				models.push({
					id: name.replace(/^models\//, ''),
					displayName: asOptionalString(model.displayName),
					inputTokenLimit: asCount(model.inputTokenLimit),
					outputTokenLimit: asCount(model.outputTokenLimit),
				});
			}
			pageToken = asOptionalString(body.nextPageToken);
			if (!pageToken) break;
		}
		return models;
	}
}
