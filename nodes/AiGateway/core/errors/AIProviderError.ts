import type { ProviderId } from '../types';

/**
 * Every failure the gateway can report, provider-neutral.
 *
 * Retry and fallback decisions are made on these codes only, never on provider message text.
 */
export type AIErrorCode =
	/** The API key was rejected. */
	| 'authentication'
	/** The key is valid but not allowed to do this (region, project, leaked key, ...). */
	| 'permission_denied'
	/** The request itself is wrong. Never retried or sent to another provider. */
	| 'invalid_request'
	/** The model does not exist or this account cannot use it. */
	| 'unsupported_model'
	/** A parameter the provider or model does not accept. */
	| 'unsupported_parameter'
	/** Prompt plus requested output exceed the model's context window. */
	| 'context_length'
	/** Too many requests right now. Waiting helps. */
	| 'rate_limit'
	/** Credit, balance or spend limit used up. Waiting does not help. */
	| 'quota_exceeded'
	/** 5xx or overload on the provider side. */
	| 'provider_unavailable'
	/** No response before the timeout. The provider may still have completed the request. */
	| 'timeout'
	/** Connection-level failure before any response (DNS, refused, reset). */
	| 'network'
	/** The response did not have the shape the adapter expects, or JSON output was invalid. */
	| 'malformed_response'
	/** No credential is attached for a provider the configuration needs. */
	| 'missing_credentials'
	/** The routing configuration cannot produce a provider to call. */
	| 'routing'
	| 'unknown';

export interface AIProviderErrorDetails {
	code: AIErrorCode;
	message: string;
	provider?: ProviderId;
	model?: string;
	httpStatus?: number;
	/** The provider's own error type / status string, e.g. "rate_limit_error". */
	providerErrorType?: string;
	/** The provider's own error code, e.g. "context_length_exceeded". */
	providerErrorCode?: string;
	/** Wait the provider asked for, from Retry-After headers. */
	retryAfterMs?: number;
	requestId?: string;
}

/** A normalized provider or gateway failure. Messages are already free of secrets. */
export class AIProviderError extends Error {
	readonly code: AIErrorCode;
	readonly provider?: ProviderId;
	readonly model?: string;
	readonly httpStatus?: number;
	readonly providerErrorType?: string;
	readonly providerErrorCode?: string;
	readonly retryAfterMs?: number;
	readonly requestId?: string;

	constructor(details: AIProviderErrorDetails) {
		super(details.message);
		this.name = 'AIProviderError';
		this.code = details.code;
		this.provider = details.provider;
		this.model = details.model;
		this.httpStatus = details.httpStatus;
		this.providerErrorType = details.providerErrorType;
		this.providerErrorCode = details.providerErrorCode;
		this.retryAfterMs = details.retryAfterMs;
		this.requestId = details.requestId;
	}

	/** A plain, JSON-safe view for workflow output. Contains no request data or headers. */
	toJSON(): Record<string, string | number | null> {
		return {
			code: this.code,
			message: this.message,
			provider: this.provider ?? null,
			model: this.model ?? null,
			httpStatus: this.httpStatus ?? null,
			providerErrorType: this.providerErrorType ?? null,
			providerErrorCode: this.providerErrorCode ?? null,
			retryAfterMs: this.retryAfterMs ?? null,
			requestId: this.requestId ?? null,
		};
	}
}

/** Thrown when routing gives up. Carries every attempt so nothing is masked by a fallback. */
export class GatewayError extends Error {
	constructor(
		readonly lastError: AIProviderError,
		readonly attempts: AttemptRecord[],
		message?: string,
	) {
		super(message ?? lastError.message);
		this.name = 'GatewayError';
	}
}

/** One provider call made during routing. */
export interface AttemptRecord {
	provider: ProviderId;
	model: string;
	/** 1-based attempt number on this provider/model. */
	attempt: number;
	outcome: 'success' | 'error';
	errorCode: AIErrorCode | null;
	errorMessage: string | null;
	httpStatus: number | null;
	latencyMs: number;
	/** Wait applied before the next attempt, if any. */
	backoffMs: number | null;
	requestId: string | null;
}
