import type { AIProviderError } from '../errors/AIProviderError';
import type { HttpClient } from '../http';
import type {
	AIRequest,
	ModelInfo,
	ProviderCapabilities,
	ProviderGenerateResult,
	ProviderId,
} from '../types';

/** What an adapter is constructed with. The API key is not here: the HttpClient adds it. */
export interface ProviderConfig {
	http: HttpClient;
	/** Overrides the adapter's default base URL (e.g. a trusted API-compatible proxy). */
	baseUrl?: string;
	/** Extra non-secret headers, e.g. OpenAI-Organization. */
	extraHeaders?: Record<string, string>;
}

/**
 * The contract every provider adapter implements. The routing engine talks only to this
 * interface, so adding a provider never touches routing code.
 */
export interface AIProvider {
	readonly id: ProviderId;
	readonly displayName: string;
	readonly capabilities: ProviderCapabilities;

	/** Send one generation request. Throws on any failure; use normalizeError to classify it. */
	generate(request: AIRequest): Promise<ProviderGenerateResult>;

	/**
	 * Check the API key with a read-only call that consumes no tokens (the model list).
	 * Resolves false when the provider rejects the key; throws for any other failure.
	 */
	validateCredentials(timeoutMs?: number): Promise<boolean>;

	/** List the models the account can use for text generation. */
	getModels(timeoutMs?: number): Promise<ModelInfo[]>;

	/** Turn anything generate/getModels threw into a normalized, secret-free error. */
	normalizeError(error: unknown, model?: string): AIProviderError;
}

export type ProviderFactory = (config: ProviderConfig) => AIProvider;
