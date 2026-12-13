import type { HttpResponse } from '../http';
import { TransportError } from '../http';
import type { ProviderId } from '../types';
import type { AIErrorCode } from './AIProviderError';
import { AIProviderError } from './AIProviderError';

/**
 * Patterns of API keys that providers sometimes echo back in error messages
 * (e.g. "Incorrect API key provided: sk-abc...xyz"). Redacted before anything is surfaced.
 */
const SECRET_PATTERNS: RegExp[] = [
	/sk-ant-[A-Za-z0-9_-]{6,}/g,
	/sk-(?:proj-|svcacct-|None-)?[A-Za-z0-9_-]{8,}/g,
	/gsk_[A-Za-z0-9]{8,}/g,
	/AIza[0-9A-Za-z_-]{20,}/g,
	/(?:Bearer|bearer)\s+[A-Za-z0-9._~+/=-]{8,}/g,
];

/**
 * Remove secrets from a message. `knownSecrets` are exact values (the configured API keys),
 * redacted wherever they appear; the patterns catch partially echoed keys.
 */
export function redact(message: string, knownSecrets: string[] = []): string {
	let result = message;
	for (const secret of knownSecrets) {
		if (secret.length >= 6) result = result.split(secret).join('[REDACTED]');
	}
	for (const pattern of SECRET_PATTERNS) result = result.replace(pattern, '[REDACTED]');
	return result;
}

/** Read Retry-After (seconds or HTTP date) or retry-after-ms. Returns ms, or undefined. */
export function parseRetryAfter(
	headers: Record<string, string>,
	now: () => number = Date.now,
): number | undefined {
	const ms = headers['retry-after-ms'];
	if (ms !== undefined && /^\d+(\.\d+)?$/.test(ms.trim())) return Math.ceil(Number(ms));
	const value = headers['retry-after'];
	if (value === undefined) return undefined;
	const trimmed = value.trim();
	if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.ceil(Number(trimmed) * 1000);
	const date = Date.parse(trimmed);
	if (!Number.isNaN(date)) return Math.max(0, date - now());
	return undefined;
}

/** The fields a provider's error body yields. All optional: bodies vary and may be HTML. */
export interface ParsedErrorBody {
	message?: string;
	type?: string;
	code?: string;
	/** Extra reason strings, e.g. Google's error.details[].reason. */
	reasons?: string[];
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

function asString(value: unknown): string | undefined {
	if (typeof value === 'string' && value !== '') return value;
	if (typeof value === 'number') return String(value);
	return undefined;
}

/**
 * Parse the error envelopes the supported providers use:
 * `{error:{message,type,code}}` (OpenAI-compatible, Anthropic) and
 * `{error:{code,message,status,details:[{reason}]}}` (Google).
 */
export function parseErrorBody(body: unknown): ParsedErrorBody {
	const root = asRecord(body);
	if (!root) {
		const text = typeof body === 'string' ? body.trim() : '';
		// HTML error pages from proxies are useless as messages; keep short text bodies only.
		return text && !text.startsWith('<') ? { message: text.slice(0, 300) } : {};
	}
	const error = asRecord(root.error) ?? root;
	const reasons: string[] = [];
	if (Array.isArray(error.details)) {
		for (const detail of error.details) {
			const reason = asString(asRecord(detail)?.reason);
			if (reason) reasons.push(reason);
		}
	}
	return {
		message: asString(error.message) ?? asString(root.message),
		type: asString(error.type) ?? asString(error.status),
		code: asString(error.code),
		reasons,
	};
}

const QUOTA_CODES = new Set([
	'insufficient_quota',
	'credit_balance_exhausted',
	'project_spend_limit_exceeded',
	'organization_spend_limit_exceeded',
	'api_key_spend_limit_exceeded',
	'organization_usage_limit_exceeded',
	'billing_error',
	'billing_hard_limit_reached',
]);

const CONTEXT_CODES = new Set(['context_length_exceeded', 'string_above_max_length']);
const UNSUPPORTED_PARAMETER_CODES = new Set(['unsupported_parameter', 'unsupported_value']);
const MODEL_CODES = new Set(['model_not_found', 'model_not_available']);
const AUTH_REASONS = new Set(['API_KEY_INVALID', 'API_KEY_EXPIRED']);

/**
 * Map an HTTP status plus the parsed provider error to a gateway error code.
 *
 * Status decides first; provider codes refine it. Message text is consulted only for two
 * cases providers do not code consistently (context length and unknown model), and only to
 * pick between two non-retryable codes, so a wording change cannot cause a retry storm.
 */
export function classifyHttpError(status: number, parsed: ParsedErrorBody): AIErrorCode {
	const code = parsed.code?.toLowerCase() ?? '';
	const type = parsed.type?.toLowerCase() ?? '';
	const message = parsed.message?.toLowerCase() ?? '';
	const reasons = parsed.reasons ?? [];

	if (reasons.some((r) => AUTH_REASONS.has(r))) return 'authentication';
	if (QUOTA_CODES.has(code) || QUOTA_CODES.has(type)) return 'quota_exceeded';

	switch (status) {
		case 401:
			return 'authentication';
		case 402:
			return 'quota_exceeded';
		case 403:
			return 'permission_denied';
		case 404:
			return 'unsupported_model';
		case 408:
		case 504:
			return 'timeout';
		case 429:
			return 'rate_limit';
		case 498: // Groq: flex-tier capacity exceeded
		case 500:
		case 502:
		case 503:
		case 529: // Anthropic: overloaded
			return 'provider_unavailable';
	}

	if (status >= 500) return 'provider_unavailable';
	if (status >= 400) {
		if (
			CONTEXT_CODES.has(code) ||
			/context (length|window)|maximum context|too many tokens/.test(message)
		) {
			return 'context_length';
		}
		if (UNSUPPORTED_PARAMETER_CODES.has(code)) return 'unsupported_parameter';
		if (MODEL_CODES.has(code) || /model .*(not found|does not exist|not supported)/.test(message)) {
			return 'unsupported_model';
		}
		return 'invalid_request';
	}
	return 'unknown';
}

const DEFAULT_MESSAGES: Record<AIErrorCode, string> = {
	authentication: 'The provider rejected the API key',
	permission_denied: 'The API key is not allowed to perform this request',
	invalid_request: 'The provider rejected the request as invalid',
	unsupported_model: 'The model was not found or is not available to this account',
	unsupported_parameter: 'The provider does not accept one of the request parameters',
	context_length: 'The prompt and requested output exceed the model context window',
	rate_limit: 'The provider is rate limiting requests',
	quota_exceeded: 'The account credit, quota or spend limit is used up',
	provider_unavailable: 'The provider is temporarily unavailable',
	timeout: 'The provider did not respond before the timeout',
	network: 'Could not connect to the provider',
	malformed_response: 'The provider response did not have the expected shape',
	missing_credentials: 'No credential is configured for this provider',
	routing: 'The routing configuration did not produce a provider to call',
	unknown: 'The provider call failed',
};

/** Build the AIProviderError for a non-2xx HTTP response. */
export function errorFromResponse(
	response: HttpResponse,
	provider: ProviderId,
	model?: string,
	requestIdHeader = 'x-request-id',
): AIProviderError {
	const parsed = parseErrorBody(response.body);
	const code = classifyHttpError(response.status, parsed);
	const detail = parsed.message ? redact(parsed.message) : DEFAULT_MESSAGES[code];
	return new AIProviderError({
		code,
		message: `${provider} returned HTTP ${response.status}: ${detail}`,
		provider,
		model,
		httpStatus: response.status,
		providerErrorType: parsed.type,
		providerErrorCode: parsed.code,
		retryAfterMs: parseRetryAfter(response.headers),
		requestId: response.headers[requestIdHeader],
	});
}

/**
 * Normalize anything an adapter call can throw. Adapters call this from `normalizeError`.
 * Unknown errors keep only their message (redacted): stack traces and attached request
 * objects, which can contain headers, are dropped.
 */
export function normalizeUnknownError(
	error: unknown,
	provider: ProviderId,
	model?: string,
): AIProviderError {
	if (error instanceof AIProviderError) return error;
	if (error instanceof TransportError) {
		return new AIProviderError({
			code: error.kind,
			message: `${provider}: ${DEFAULT_MESSAGES[error.kind]} (${redact(error.message)})`,
			provider,
			model,
		});
	}
	const message = error instanceof Error ? error.message : String(error);
	return new AIProviderError({
		code: 'unknown',
		message: `${provider}: ${redact(message)}`,
		provider,
		model,
	});
}

export function malformed(provider: ProviderId, model: string, what: string): AIProviderError {
	return new AIProviderError({
		code: 'malformed_response',
		message: `${provider}: ${DEFAULT_MESSAGES.malformed_response} (${what})`,
		provider,
		model,
	});
}

export function defaultMessage(code: AIErrorCode): string {
	return DEFAULT_MESSAGES[code];
}
