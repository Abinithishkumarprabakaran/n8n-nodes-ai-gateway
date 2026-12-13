import type { IDataObject, INode, JsonObject } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import type { AIErrorCode, AttemptRecord } from '../core/errors/AIProviderError';
import { AIProviderError, GatewayError } from '../core/errors/AIProviderError';
import { redact } from '../core/errors/ErrorNormalizer';

/** Codes that come from talking to a provider even when there is no HTTP status. */
const PROVIDER_SIDE_CODES = new Set<AIErrorCode>(['timeout', 'network', 'malformed_response']);

const HINTS: Partial<Record<AIErrorCode, string>> = {
	authentication: 'Check the API key in the provider credential.',
	permission_denied: 'Check that the key, its project and its region may use this model.',
	unsupported_model: "Check the model ID with the 'Model > Get Many' operation.",
	unsupported_parameter: "Remove the parameter or set 'Unsupported Parameters' to 'Drop and Warn'.",
	context_length: "Shorten the prompt or lower 'Maximum Output Tokens'.",
	rate_limit: 'Wait and run again, raise the retries, or add a fallback candidate.',
	quota_exceeded: "Add credit or raise the spend limit in the provider's console.",
	provider_unavailable: 'The provider is having trouble. Retry later or add a fallback candidate.',
	timeout: "Raise 'Timeout (Ms)'. The provider may have finished and billed the timed-out call.",
	network: 'Check the base URL in the credential and the network connection of n8n.',
	malformed_response:
		'The provider answered in an unexpected shape, or JSON output was not valid JSON.',
	missing_credentials: 'Select a credential for every provider the node uses.',
	routing: 'Check the routing strategy, candidates and constraints.',
	invalid_request: 'Check the prompt and the options for values the provider does not accept.',
};

/** Deep-copy JSON-safe data, redacting the configured API keys from every string. */
export function sanitize<T>(value: T, secrets: string[]): T {
	if (typeof value === 'string') return redact(value, secrets) as unknown as T;
	if (Array.isArray(value)) return value.map((v: unknown) => sanitize(v, secrets)) as unknown as T;
	if (value !== null && typeof value === 'object') {
		const result: Record<string, unknown> = {};
		for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
			result[key] = sanitize(entry, secrets);
		}
		return result as T;
	}
	return value;
}

function toGatewayError(error: unknown): GatewayError {
	if (error instanceof GatewayError) return error;
	if (error instanceof AIProviderError) return new GatewayError(error, []);
	return new GatewayError(
		new AIProviderError({
			code: 'unknown',
			message: error instanceof Error ? error.message : String(error),
		}),
		[],
	);
}

function summarizeAttempts(attempts: AttemptRecord[]): string {
	return attempts
		.map(
			(a) =>
				`${a.provider}/${a.model} #${a.attempt}: ${a.outcome === 'success' ? 'ok' : (a.errorCode ?? 'error')}${
					a.httpStatus ? ` (HTTP ${a.httpStatus})` : ''
				}`,
		)
		.join('; ');
}

/** The JSON item emitted for a failed item when "Continue On Fail" is on. */
export function failureOutput(error: unknown, secrets: string[]): IDataObject {
	const gateway = toGatewayError(error);
	return sanitize(
		{
			success: false,
			error: { ...gateway.lastError.toJSON(), message: gateway.message },
			routing: {
				attempts: gateway.attempts.length,
				attemptLog: gateway.attempts as unknown as IDataObject[],
			},
		},
		secrets,
	);
}

function failureCause(error: AIProviderError) {
	switch (error.code) {
		case 'rate_limit':
			return { cause: 'rate-limited' as const, retryAfterMs: error.retryAfterMs };
		case 'quota_exceeded':
			return { cause: 'quota-exhausted' as const };
		case 'provider_unavailable':
			return { cause: 'temporarily-unavailable' as const, retryAfterMs: error.retryAfterMs };
		case 'authentication':
			return { cause: 'credential-invalid' as const };
		case 'unsupported_model':
			return { cause: 'configuration-invalid' as const };
		default:
			return undefined;
	}
}

/**
 * Turn a gateway failure into the n8n error: NodeApiError for provider responses (with the
 * HTTP code), NodeOperationError for configuration problems. The error body is built from
 * the normalized error only, never from the raw HTTP error, which can carry request headers.
 */
export function toNodeError(
	node: INode,
	error: unknown,
	itemIndex: number,
	secrets: string[],
): NodeApiError | NodeOperationError {
	const gateway = toGatewayError(error);
	const last = gateway.lastError;
	const message = redact(gateway.message, secrets);
	const attempts = summarizeAttempts(gateway.attempts);
	const description = redact(
		[HINTS[last.code], attempts ? `Attempts: ${attempts}` : undefined].filter(Boolean).join(' '),
		secrets,
	);

	// Provider responses become NodeApiError; configuration problems found before any call
	// (routing, missing credentials, unsupported parameters) become NodeOperationError.
	const fromProvider = last.httpStatus !== undefined || PROVIDER_SIDE_CODES.has(last.code);
	if (!fromProvider) {
		return new NodeOperationError(node, message, { itemIndex, description });
	}
	const body = sanitize(
		{ ...last.toJSON(), attempts: gateway.attempts as unknown as IDataObject[] },
		secrets,
	) as unknown as JsonObject;
	return new NodeApiError(node, body, {
		message,
		description,
		itemIndex,
		httpCode: last.httpStatus !== undefined ? String(last.httpStatus) : undefined,
		failure: failureCause(last),
	});
}
