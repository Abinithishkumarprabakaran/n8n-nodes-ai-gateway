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

export const ANTHROPIC_DEFAULT_BASE_URL = 'https://api.anthropic.com';

/**
 * Claude Messages API version sent in the `anthropic-version` header. On this version the
 * Messages API rejects `temperature`, `top_p` and `top_k` for every model, so the adapter
 * declares them unsupported instead of keeping a per-model list.
 */
export const ANTHROPIC_API_VERSION = '2026-10-21';

/** The Messages API requires max_tokens. Sent when the workflow does not set one. */
export const ANTHROPIC_DEFAULT_MAX_TOKENS = 4096;

const STOP_REASONS: Record<string, FinishReason> = {
	end_turn: 'stop',
	stop_sequence: 'stop',
	max_tokens: 'length',
	model_context_window_exceeded: 'length',
	refusal: 'content_filter',
	tool_use: 'tool_calls',
};

export class AnthropicAdapter extends BaseAdapter {
	readonly id = 'anthropic';
	readonly displayName = 'Anthropic';
	readonly capabilities: ProviderCapabilities = {
		temperature: false,
		topP: false,
		responseFormats: ['text', 'json_schema'],
	};
	protected readonly requestIdHeader = 'request-id';

	constructor(config: ProviderConfig) {
		super(config, ANTHROPIC_DEFAULT_BASE_URL);
	}

	private headers(): Record<string, string> {
		return { 'anthropic-version': ANTHROPIC_API_VERSION };
	}

	/** The request body. Exposed for tests that check parameter mapping. */
	buildBody(request: AIRequest): Record<string, unknown> {
		const body: Record<string, unknown> = {
			model: request.model,
			max_tokens: request.maxOutputTokens ?? ANTHROPIC_DEFAULT_MAX_TOKENS,
			messages: [{ role: 'user', content: request.userPrompt }],
		};
		if (request.systemPrompt) body.system = request.systemPrompt;
		if (request.responseFormat === 'json_schema') {
			body.output_config = {
				format: { type: 'json_schema', schema: request.jsonSchema ?? {} },
			};
		}
		return body;
	}

	async generate(request: AIRequest): Promise<ProviderGenerateResult> {
		const response = await this.send(
			{
				method: 'POST',
				url: joinUrl(this.baseUrl, '/v1/messages'),
				headers: { ...this.headers(), 'content-type': 'application/json' },
				body: this.buildBody(request),
				timeoutMs: request.timeoutMs,
			},
			request.model,
		);

		const body = asRecord(response.body);
		const content = asArray(body?.content);
		if (!body || !content) {
			throw malformed(this.id, request.model, 'no content array in the response');
		}

		// Join text blocks only; thinking and other block types are not part of the answer.
		const text = content
			.map((block) => asRecord(block))
			.filter((block) => block?.type === 'text')
			.map((block) => asOptionalString(block?.text) ?? '')
			.join('');

		const rawFinishReason = asOptionalString(body.stop_reason);
		const finishReason = rawFinishReason ? (STOP_REASONS[rawFinishReason] ?? 'other') : 'other';
		const refusal =
			rawFinishReason === 'refusal'
				? (asOptionalString(asRecord(body.stop_details)?.explanation) ??
					'The model declined to respond')
				: null;

		const usage = asRecord(body.usage);
		const uncached = asCount(usage?.input_tokens);
		const cacheRead = asCount(usage?.cache_read_input_tokens);
		const cacheWrite = asCount(usage?.cache_creation_input_tokens);
		// input_tokens excludes cached tokens; report the full prompt size like other providers.
		const inputTokens = sumCounts(uncached, cacheRead, cacheWrite);
		const outputTokens = asCount(usage?.output_tokens);

		const warnings: string[] = [];
		if (request.maxOutputTokens === undefined) {
			warnings.push(
				`Anthropic requires a maximum output length; sent ${ANTHROPIC_DEFAULT_MAX_TOKENS} tokens because 'Maximum Output Tokens' is not set`,
			);
		}

		return {
			text,
			refusal,
			finishReason,
			rawFinishReason,
			reportedModel: asOptionalString(body.model),
			usage: {
				inputTokens,
				outputTokens,
				totalTokens: sumCounts(inputTokens, outputTokens),
				cachedInputTokens: cacheRead,
				// Anthropic counts thinking inside output_tokens without a separate figure.
				reasoningTokens: null,
			},
			requestId: response.headers[this.requestIdHeader] ?? null,
			warnings,
			raw: body,
		};
	}

	async getModels(timeoutMs = DEFAULT_READ_TIMEOUT_MS): Promise<ModelInfo[]> {
		const models: ModelInfo[] = [];
		let afterId: string | null = null;
		for (let page = 0; page < MAX_MODEL_PAGES; page++) {
			const query: string = afterId ? `&after_id=${encodeURIComponent(afterId)}` : '';
			const response = await this.send({
				method: 'GET',
				url: joinUrl(this.baseUrl, `/v1/models?limit=1000${query}`),
				headers: this.headers(),
				timeoutMs,
			});
			const body = asRecord(response.body);
			const data = asArray(body?.data);
			if (!data) throw malformed(this.id, '', 'no data array in the model list');
			for (const entry of data) {
				const model = asRecord(entry);
				const id = asOptionalString(model?.id);
				if (!model || !id) continue;
				models.push({
					id,
					displayName: asOptionalString(model.display_name),
					inputTokenLimit: asCount(model.max_input_tokens),
					outputTokenLimit: asCount(model.max_tokens),
				});
			}
			afterId = body?.has_more === true ? asOptionalString(body.last_id) : null;
			if (!afterId) break;
		}
		return models;
	}
}
