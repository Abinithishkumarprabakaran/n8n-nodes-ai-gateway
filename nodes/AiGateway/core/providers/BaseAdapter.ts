import type { AIProviderError } from '../errors/AIProviderError';
import { errorFromResponse, normalizeUnknownError } from '../errors/ErrorNormalizer';
import type { HttpRequest, HttpResponse } from '../http';
import type {
	AIRequest,
	ModelInfo,
	ProviderCapabilities,
	ProviderGenerateResult,
	ProviderId,
} from '../types';
import type { AIProvider, ProviderConfig } from './AIProvider';

/** Timeout for read-only calls (model list, credential check) when the caller gives none. */
export const DEFAULT_READ_TIMEOUT_MS = 15_000;

/** Maximum pages fetched when listing models, so a misbehaving cursor cannot loop forever. */
export const MAX_MODEL_PAGES = 10;

/** Shared plumbing: base URL handling, HTTP status checks and error normalization. */
export abstract class BaseAdapter implements AIProvider {
	abstract readonly id: ProviderId;
	abstract readonly displayName: string;
	abstract readonly capabilities: ProviderCapabilities;

	/** Response header holding the provider's request id. */
	protected readonly requestIdHeader: string = 'x-request-id';
	protected readonly baseUrl: string;

	constructor(
		protected readonly config: ProviderConfig,
		defaultBaseUrl: string,
	) {
		const custom = config.baseUrl?.trim();
		this.baseUrl = (custom ? custom : defaultBaseUrl).replace(/\/+$/, '');
	}

	abstract generate(request: AIRequest): Promise<ProviderGenerateResult>;
	abstract getModels(timeoutMs?: number): Promise<ModelInfo[]>;

	/** Send a request; resolve only for 2xx, otherwise throw the normalized error. */
	protected async send(request: HttpRequest, model?: string): Promise<HttpResponse> {
		const response = await this.config.http({
			...request,
			headers: { ...this.config.extraHeaders, ...request.headers },
		});
		if (response.status < 200 || response.status >= 300) {
			throw errorFromResponse(response, this.id, model, this.requestIdHeader);
		}
		return response;
	}

	normalizeError(error: unknown, model?: string): AIProviderError {
		return normalizeUnknownError(error, this.id, model);
	}

	async validateCredentials(timeoutMs = DEFAULT_READ_TIMEOUT_MS): Promise<boolean> {
		try {
			await this.getModels(timeoutMs);
			return true;
		} catch (error) {
			const normalized = this.normalizeError(error);
			if (normalized.code === 'authentication' || normalized.code === 'permission_denied') {
				return false;
			}
			throw normalized;
		}
	}
}

/* Small, defensive readers for untyped JSON. */

export function asRecord(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

export function asArray(value: unknown): unknown[] | undefined {
	return Array.isArray(value) ? value : undefined;
}

/** A non-negative integer or null. Anything else (missing, string, NaN) is "not reported". */
export function asCount(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function asOptionalString(value: unknown): string | null {
	return typeof value === 'string' && value !== '' ? value : null;
}

/** Sum counts where at least one is reported; null when none is. */
export function sumCounts(...values: Array<number | null>): number | null {
	const known = values.filter((v): v is number => v !== null);
	return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
}
