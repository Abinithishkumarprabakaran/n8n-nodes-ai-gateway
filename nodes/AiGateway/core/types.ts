/**
 * Provider-neutral data contracts shared by the adapters, the routing engine and the n8n layer.
 *
 * Nothing in `core/` imports n8n: the node translates its parameters into these types and the
 * engine's results back into n8n items. That keeps the engine testable with plain mocks.
 */

/** Identifier of a provider adapter registered in the ProviderRegistry. */
export type ProviderId = string;

export type ResponseFormat = 'text' | 'json_object' | 'json_schema';

/** A provider-neutral generation request. Optional fields are left out of the provider call. */
export interface AIRequest {
	model: string;
	systemPrompt?: string;
	userPrompt: string;
	temperature?: number;
	topP?: number;
	maxOutputTokens?: number;
	responseFormat: ResponseFormat;
	/** JSON Schema object, required when responseFormat is 'json_schema'. */
	jsonSchema?: Record<string, unknown>;
	/** Name sent with the schema where the provider asks for one. */
	jsonSchemaName?: string;
	/**
	 * Ask for strict schema adherence where the provider offers the choice (OpenAI, Groq).
	 * Strict mode needs every property in `required` and `additionalProperties: false`.
	 */
	jsonSchemaStrict?: boolean;
	/** Per-attempt request timeout in milliseconds. */
	timeoutMs: number;
}

/** Why the model stopped, mapped to a small common set. The provider's own value is kept too. */
export type FinishReason = 'stop' | 'length' | 'content_filter' | 'tool_calls' | 'other';

/**
 * Token counts as the provider reported them. A count the provider did not report is `null`,
 * never 0, so a missing value cannot be mistaken for a real one.
 */
export interface TokenUsage {
	/** All prompt tokens, including any served from a prompt cache. */
	inputTokens: number | null;
	/** All generated tokens, including reasoning/thinking tokens. */
	outputTokens: number | null;
	totalTokens: number | null;
	/** Part of inputTokens served from the provider's prompt cache, when reported. */
	cachedInputTokens: number | null;
	/** Part of outputTokens spent on reasoning/thinking, when reported. */
	reasoningTokens: number | null;
}

/** What an adapter returns for one successful call. */
export interface ProviderGenerateResult {
	text: string;
	/** Present when the model declined to answer and the provider reports it separately. */
	refusal: string | null;
	finishReason: FinishReason;
	/** The provider's own stop/finish value, unmodified. */
	rawFinishReason: string | null;
	/** Model name the provider reported serving the request with, if any. */
	reportedModel: string | null;
	usage: TokenUsage;
	/** Provider request id from the response headers, for support tickets. */
	requestId: string | null;
	/** Adapter notes, e.g. a default it had to fill in. */
	warnings: string[];
	/** The parsed provider response body. Only returned to the user on request. */
	raw: unknown;
}

export interface ModelInfo {
	id: string;
	displayName: string | null;
	/** Context window, when the provider's model list reports it. */
	inputTokenLimit: number | null;
	outputTokenLimit: number | null;
}

/** What an adapter can accept. The engine checks requests against this before calling. */
export interface ProviderCapabilities {
	temperature: boolean;
	topP: boolean;
	responseFormats: ResponseFormat[];
}

/** One price row the user configured. Prices are per 1,000,000 tokens. */
export interface ModelPrice {
	provider: ProviderId;
	model: string;
	inputPerMillion: number;
	outputPerMillion: number;
	/** Price for cached prompt tokens. When absent, cached tokens are priced as input. */
	cachedInputPerMillion?: number;
	currency: string;
}

export interface CostEstimate {
	/** Estimated cost from configured prices, or null when it cannot be computed. */
	estimatedCost: number | null;
	currency: string | null;
	/**
	 * Where the number comes from. None of the supported APIs return a billed amount in their
	 * responses, so this is always an estimate from user-configured prices, never a charge.
	 */
	basis: 'configured_pricing' | 'no_pricing_configured' | 'usage_not_reported';
}
