import { malformed } from '../errors/ErrorNormalizer';
import { joinUrl } from '../http';
import type {
	AIRequest,
	FinishReason,
	ModelInfo,
	ProviderCapabilities,
	ProviderGenerateResult,
	ProviderId,
	TokenUsage,
} from '../types';
import type { ProviderConfig } from './AIProvider';
import {
	asArray,
	asCount,
	asOptionalString,
	asRecord,
	BaseAdapter,
	DEFAULT_READ_TIMEOUT_MS,
	sumCounts,
} from './BaseAdapter';

/** What differs between the OpenAI-compatible Chat Completions APIs this package supports. */
export interface OpenAiCompatibleSpec {
	id: ProviderId;
	displayName: string;
	defaultBaseUrl: string;
	/** OpenAI and Groq deprecated `max_tokens` in favour of `max_completion_tokens`. */
	maxTokensField: 'max_completion_tokens' | 'max_tokens';
	capabilities: ProviderCapabilities;
}

const FINISH_REASONS: Record<string, FinishReason> = {
	stop: 'stop',
	length: 'length',
	content_filter: 'content_filter',
	tool_calls: 'tool_calls',
	function_call: 'tool_calls',
};

/** Chat Completions (`POST /chat/completions`) and model list (`GET /models`). */
export class OpenAiCompatibleAdapter extends BaseAdapter {
	readonly id: ProviderId;
	readonly displayName: string;
	readonly capabilities: ProviderCapabilities;

	constructor(
		private readonly spec: OpenAiCompatibleSpec,
		config: ProviderConfig,
	) {
		super(config, spec.defaultBaseUrl);
		this.id = spec.id;
		this.displayName = spec.displayName;
		this.capabilities = spec.capabilities;
	}

	/** The request body. Exposed for tests that check parameter mapping. */
	buildBody(request: AIRequest): Record<string, unknown> {
		const messages: Array<{ role: string; content: string }> = [];
		if (request.systemPrompt) messages.push({ role: 'system', content: request.systemPrompt });
		messages.push({ role: 'user', content: request.userPrompt });

		const body: Record<string, unknown> = { model: request.model, messages };
		if (request.temperature !== undefined) body.temperature = request.temperature;
		if (request.topP !== undefined) body.top_p = request.topP;
		if (request.maxOutputTokens !== undefined) {
			body[this.spec.maxTokensField] = request.maxOutputTokens;
		}
		if (request.responseFormat === 'json_object') {
			body.response_format = { type: 'json_object' };
		} else if (request.responseFormat === 'json_schema') {
			body.response_format = {
				type: 'json_schema',
				json_schema: {
					name: request.jsonSchemaName ?? 'response',
					schema: request.jsonSchema ?? {},
					strict: request.jsonSchemaStrict ?? true,
				},
			};
		}
		return body;
	}

	async generate(request: AIRequest): Promise<ProviderGenerateResult> {
		const response = await this.send(
			{
				method: 'POST',
				url: joinUrl(this.baseUrl, '/chat/completions'),
				headers: { 'content-type': 'application/json' },
				body: this.buildBody(request),
				timeoutMs: request.timeoutMs,
			},
			request.model,
		);

		const body = asRecord(response.body);
		const choice = asRecord(asArray(body?.choices)?.[0]);
		const message = asRecord(choice?.message);
		if (!body || !choice || !message) {
			throw malformed(this.id, request.model, 'no choices[0].message in the response');
		}

		const rawFinishReason = asOptionalString(choice.finish_reason);
		return {
			text: readContent(message.content),
			refusal: asOptionalString(message.refusal),
			finishReason: rawFinishReason ? (FINISH_REASONS[rawFinishReason] ?? 'other') : 'other',
			rawFinishReason,
			reportedModel: asOptionalString(body.model),
			usage: readUsage(body.usage),
			requestId: response.headers[this.requestIdHeader] ?? null,
			warnings: [],
			raw: body,
		};
	}

	async getModels(timeoutMs = DEFAULT_READ_TIMEOUT_MS): Promise<ModelInfo[]> {
		const response = await this.send({
			method: 'GET',
			url: joinUrl(this.baseUrl, '/models'),
			timeoutMs,
		});
		const data = asArray(asRecord(response.body)?.data);
		if (!data) throw malformed(this.id, '', 'no data array in the model list');
		const models: ModelInfo[] = [];
		for (const entry of data) {
			const model = asRecord(entry);
			const id = asOptionalString(model?.id);
			if (!model || !id) continue;
			models.push({
				id,
				displayName: asOptionalString(model.name),
				inputTokenLimit: asCount(model.context_window),
				outputTokenLimit: asCount(model.max_completion_tokens) ?? asCount(model.max_output_tokens),
			});
		}
		return models.sort((a, b) => a.id.localeCompare(b.id));
	}
}

/** Content is normally a string; some compatible servers return an array of text parts. */
function readContent(content: unknown): string {
	if (typeof content === 'string') return content;
	const parts = asArray(content);
	if (!parts) return '';
	return parts.map((part) => asOptionalString(asRecord(part)?.text) ?? '').join('');
}

function readUsage(value: unknown): TokenUsage {
	const usage = asRecord(value);
	const inputTokens = asCount(usage?.prompt_tokens);
	const outputTokens = asCount(usage?.completion_tokens);
	return {
		inputTokens,
		outputTokens,
		totalTokens: asCount(usage?.total_tokens) ?? sumCounts(inputTokens, outputTokens),
		// OpenAI and Groq report prompt_tokens_details.cached_tokens; DeepSeek also reports
		// prompt_cache_hit_tokens.
		cachedInputTokens:
			asCount(asRecord(usage?.prompt_tokens_details)?.cached_tokens) ??
			asCount(usage?.prompt_cache_hit_tokens),
		reasoningTokens: asCount(asRecord(usage?.completion_tokens_details)?.reasoning_tokens),
	};
}
