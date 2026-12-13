import type { AIProviderError } from '../errors/AIProviderError';

/**
 * What to do when a call times out. The client cannot know whether the provider finished (and
 * billed) the request, so repeating it may pay twice:
 * - fail: stop; neither retry nor fall back.
 * - fallback: do not repeat it on the same provider, but move to the next candidate (default).
 * - retry: retry on the same provider like a transient error, then fall back.
 */
export type TimeoutHandling = 'fail' | 'fallback' | 'retry';

export interface RetryPolicy {
	/** Retries per candidate after the first attempt. 0 disables retries. */
	maxRetries: number;
	initialBackoffMs: number;
	maxBackoffMs: number;
	/** Randomize waits between 50% and 100% of the computed backoff. */
	jitter: boolean;
	timeoutHandling: TimeoutHandling;
}

/** Hard ceilings so a configuration cannot create an unbounded loop. */
export const RETRY_LIMITS = {
	maxRetries: 10,
	maxBackoffMs: 300_000,
	maxTotalAttempts: 50,
} as const;

/** Failures that a short wait can fix. Everything else is permanent for this provider. */
export function isRetryable(error: AIProviderError, policy: RetryPolicy): boolean {
	switch (error.code) {
		case 'rate_limit':
		case 'provider_unavailable':
		case 'network':
			return true;
		case 'timeout':
			return policy.timeoutHandling === 'retry';
		default:
			return false;
	}
}

/**
 * Wait before retry number `retryIndex` (0-based): exponential backoff capped at
 * `maxBackoffMs`, raised to the provider's Retry-After when it asks for longer. Returns null
 * when the provider asks for a wait longer than `maxBackoffMs`: retrying sooner would be
 * rejected again, so the caller should fall back instead.
 */
export function backoffDelay(
	retryIndex: number,
	policy: RetryPolicy,
	retryAfterMs: number | undefined,
	random: () => number = Math.random,
): number | null {
	if (retryAfterMs !== undefined && retryAfterMs > policy.maxBackoffMs) return null;
	const exponential = Math.min(policy.maxBackoffMs, policy.initialBackoffMs * 2 ** retryIndex);
	const delay = policy.jitter ? exponential / 2 + random() * (exponential / 2) : exponential;
	return Math.round(Math.max(delay, retryAfterMs ?? 0));
}

/** Clamp user input to the hard limits. */
export function sanitizeRetryPolicy(policy: RetryPolicy): RetryPolicy {
	const clamp = (value: number, min: number, max: number) =>
		Math.min(max, Math.max(min, Number.isFinite(value) ? Math.floor(value) : min));
	return {
		...policy,
		maxRetries: clamp(policy.maxRetries, 0, RETRY_LIMITS.maxRetries),
		initialBackoffMs: clamp(policy.initialBackoffMs, 0, RETRY_LIMITS.maxBackoffMs),
		maxBackoffMs: clamp(policy.maxBackoffMs, 0, RETRY_LIMITS.maxBackoffMs),
	};
}
