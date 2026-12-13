import { describe, expect, it } from 'vitest';
import {
	CostEstimator,
	estimatePromptTokens,
} from '../../nodes/AiGateway/core/usage/CostEstimator';
import { LatencyTracker } from '../../nodes/AiGateway/core/usage/LatencyTracker';
import type { TokenUsage } from '../../nodes/AiGateway/core/types';

const usage: TokenUsage = {
	inputTokens: 1_000_000,
	outputTokens: 500_000,
	totalTokens: 1_500_000,
	cachedInputTokens: 200_000,
	reasoningTokens: null,
};

describe('CostEstimator (test 14)', () => {
	const costs = new CostEstimator([
		{
			provider: 'anthropic',
			model: 'exact',
			inputPerMillion: 3,
			outputPerMillion: 15,
			cachedInputPerMillion: 0.3,
			currency: 'USD',
		},
		{ provider: 'anthropic', model: '*', inputPerMillion: 1, outputPerMillion: 5, currency: 'EUR' },
	]);

	it('prices cached input separately when a cached price is set', () => {
		// 800k * 3 + 200k * 0.3 + 500k * 15 = 2.4 + 0.06 + 7.5
		expect(costs.estimate('anthropic', 'exact', usage)).toEqual({
			estimatedCost: 9.96,
			currency: 'USD',
			basis: 'configured_pricing',
		});
	});

	it("falls back to the provider's * row and prices cached tokens as input", () => {
		// 1M * 1 + 500k * 5
		expect(costs.estimate('anthropic', 'other', usage)).toEqual({
			estimatedCost: 3.5,
			currency: 'EUR',
			basis: 'configured_pricing',
		});
	});

	it('returns null instead of guessing when no price or no usage is known', () => {
		expect(costs.estimate('openai', 'x', usage)).toEqual({
			estimatedCost: null,
			currency: null,
			basis: 'no_pricing_configured',
		});
		expect(costs.estimate('anthropic', 'exact', { ...usage, outputTokens: null })).toMatchObject({
			estimatedCost: null,
			basis: 'usage_not_reported',
		});
	});

	it('computes the worst-case cost used for routing', () => {
		expect(costs.upperBound('anthropic', 'exact', 2000, 1000)).toBe(0.021);
		expect(costs.upperBound('groq', 'x', 2000, 1000)).toBeNull();
	});
});

describe('estimatePromptTokens', () => {
	it('uses about four characters per token', () => {
		expect(estimatePromptTokens('a'.repeat(10), undefined, 'b'.repeat(6))).toBe(4);
	});
});

describe('LatencyTracker', () => {
	it('keeps an exponentially weighted average per provider and model', () => {
		const state = {};
		const tracker = new LatencyTracker(state);
		tracker.record('openai', 'm', 1000);
		tracker.record('openai', 'm', 2000);
		expect(tracker.get('openai', 'm')).toEqual({ ewmaMs: 1300, samples: 2 });
		expect(tracker.get('openai', 'other')).toBeNull();
	});
});
