import { describe, expect, it } from 'vitest';
import { AIProviderError } from '../../nodes/AiGateway/core/errors/AIProviderError';
import { shouldFallback } from '../../nodes/AiGateway/core/routing/FallbackManager';
import type { RetryPolicy } from '../../nodes/AiGateway/core/routing/RetryManager';
import {
	backoffDelay,
	isRetryable,
	RETRY_LIMITS,
	sanitizeRetryPolicy,
} from '../../nodes/AiGateway/core/routing/RetryManager';

const policy: RetryPolicy = {
	maxRetries: 3,
	initialBackoffMs: 500,
	maxBackoffMs: 3000,
	jitter: false,
	timeoutHandling: 'fallback',
};

const err = (code: AIProviderError['code']) => new AIProviderError({ code, message: code });

describe('backoffDelay', () => {
	it('doubles from the initial wait and caps at the maximum', () => {
		expect([0, 1, 2, 3].map((i) => backoffDelay(i, policy, undefined))).toEqual([
			500, 1000, 2000, 3000,
		]);
	});

	it('keeps jittered waits between 50% and 100%', () => {
		const jittered = { ...policy, jitter: true };
		expect(backoffDelay(1, jittered, undefined, () => 0)).toBe(500);
		expect(backoffDelay(1, jittered, undefined, () => 1)).toBe(1000);
	});

	it('honours Retry-After within the cap and refuses beyond it', () => {
		expect(backoffDelay(0, policy, 2500)).toBe(2500);
		expect(backoffDelay(0, policy, 5000)).toBeNull();
	});
});

describe('isRetryable', () => {
	it('retries transient errors only', () => {
		for (const code of ['rate_limit', 'provider_unavailable', 'network'] as const) {
			expect(isRetryable(err(code), policy)).toBe(true);
		}
		for (const code of [
			'authentication',
			'invalid_request',
			'unsupported_model',
			'quota_exceeded',
			'context_length',
		] as const) {
			expect(isRetryable(err(code), policy)).toBe(false);
		}
	});

	it('retries timeouts only when asked to', () => {
		expect(isRetryable(err('timeout'), policy)).toBe(false);
		expect(isRetryable(err('timeout'), { ...policy, timeoutHandling: 'retry' })).toBe(true);
	});
});

describe('sanitizeRetryPolicy', () => {
	it('clamps values to the hard limits', () => {
		const clamped = sanitizeRetryPolicy({
			...policy,
			maxRetries: 999,
			maxBackoffMs: -5,
			initialBackoffMs: Number.NaN,
		});
		expect(clamped.maxRetries).toBe(RETRY_LIMITS.maxRetries);
		expect(clamped.maxBackoffMs).toBe(0);
		expect(clamped.initialBackoffMs).toBe(0);
	});
});

describe('shouldFallback', () => {
	const fallback = {
		enabled: true,
		fallbackOn: ['rate_limit', 'invalid_request'] as const,
		timeoutHandling: 'fallback' as const,
	};

	it('never falls back on an invalid request, even if listed', () => {
		expect(shouldFallback(err('invalid_request'), fallback)).toBe(false);
		expect(shouldFallback(err('rate_limit'), fallback)).toBe(true);
	});

	it('uses timeout handling for timeouts and respects the switch', () => {
		expect(shouldFallback(err('timeout'), fallback)).toBe(true);
		expect(shouldFallback(err('timeout'), { ...fallback, timeoutHandling: 'fail' })).toBe(false);
		expect(shouldFallback(err('rate_limit'), { ...fallback, enabled: false })).toBe(false);
	});
});
