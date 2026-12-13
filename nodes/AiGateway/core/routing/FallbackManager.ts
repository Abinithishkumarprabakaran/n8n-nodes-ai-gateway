import type { AIErrorCode, AIProviderError } from '../errors/AIProviderError';
import type { TimeoutHandling } from './RetryManager';

/**
 * Errors after which trying the next candidate is allowed at all. `invalid_request`,
 * `missing_credentials`, `routing` and `unknown` are deliberately absent: another provider
 * would get the same bad request or configuration, and an unknown failure is not assumed safe
 * to repeat. Timeouts are governed by TimeoutHandling instead of this list.
 */
export const FALLBACK_ELIGIBLE_CODES: readonly AIErrorCode[] = [
	'rate_limit',
	'provider_unavailable',
	'network',
	'quota_exceeded',
	'authentication',
	'permission_denied',
	'unsupported_model',
	'unsupported_parameter',
	'context_length',
	'malformed_response',
];

/** Provider-side, transient or account-level failures: the defaults for "Fall Back On". */
export const DEFAULT_FALLBACK_ON: readonly AIErrorCode[] = [
	'rate_limit',
	'provider_unavailable',
	'network',
	'quota_exceeded',
];

export interface FallbackPolicy {
	enabled: boolean;
	/** Error codes after which the next candidate is tried. */
	fallbackOn: readonly AIErrorCode[];
	timeoutHandling: TimeoutHandling;
}

export function shouldFallback(error: AIProviderError, policy: FallbackPolicy): boolean {
	if (!policy.enabled) return false;
	if (error.code === 'timeout') return policy.timeoutHandling !== 'fail';
	return FALLBACK_ELIGIBLE_CODES.includes(error.code) && policy.fallbackOn.includes(error.code);
}
