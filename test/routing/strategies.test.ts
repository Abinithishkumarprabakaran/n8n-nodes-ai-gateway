import { describe, expect, it } from 'vitest';
import type {
	PlanContext,
	RoutingConfig,
} from '../../nodes/AiGateway/core/routing/RoutingStrategies';
import { parseManualTarget, planRoute } from '../../nodes/AiGateway/core/routing/RoutingStrategies';
import { CostEstimator } from '../../nodes/AiGateway/core/usage/CostEstimator';
import type { GatewayState } from '../../nodes/AiGateway/core/usage/LatencyTracker';
import { LatencyTracker } from '../../nodes/AiGateway/core/usage/LatencyTracker';

const candidates = [
	{ provider: 'openai', model: 'o-big', priority: 2 },
	{ provider: 'anthropic', model: 'c-1', priority: 1 },
	{ provider: 'groq', model: 'g-1', priority: 2 },
];

function ctx(overrides: Partial<PlanContext> = {}, state: GatewayState = {}): PlanContext {
	return {
		isKnownProvider: (id) => ['openai', 'anthropic', 'gemini', 'groq', 'deepseek'].includes(id),
		costs: new CostEstimator([
			{
				provider: 'openai',
				model: 'o-big',
				inputPerMillion: 5,
				outputPerMillion: 20,
				currency: 'USD',
			},
			{
				provider: 'groq',
				model: '*',
				inputPerMillion: 0.1,
				outputPerMillion: 0.2,
				currency: 'USD',
			},
		]),
		latency: new LatencyTracker(state),
		state,
		promptTokenEstimate: 1000,
		maxOutputTokens: 500,
		...overrides,
	};
}

const order = (config: RoutingConfig, context = ctx()) =>
	planRoute(config, context).ordered.map((c) => `${c.provider}:${c.model}`);

describe('planRoute', () => {
	it('priority: lowest number first, ties keep row order', () => {
		expect(order({ strategy: 'priority', candidates })).toEqual([
			'anthropic:c-1',
			'openai:o-big',
			'groq:g-1',
		]);
	});

	it('roundRobin: rotates one position per call and persists the counter', () => {
		const state: GatewayState = {};
		const context = ctx({}, state);
		const config: RoutingConfig = { strategy: 'roundRobin', candidates };
		expect(order(config, context)[0]).toBe('anthropic:c-1');
		expect(order(config, context)[0]).toBe('openai:o-big');
		expect(order(config, context)[0]).toBe('groq:g-1');
		expect(order(config, context)[0]).toBe('anthropic:c-1');
		expect(state.roundRobinCounter).toBe(4);
	});

	it('singleProvider: keeps only the chosen provider', () => {
		expect(order({ strategy: 'singleProvider', targetProvider: 'groq', candidates })).toEqual([
			'groq:g-1',
		]);
		expect(() =>
			planRoute({ strategy: 'singleProvider', targetProvider: 'gemini', candidates }, ctx()),
		).toThrow(/No candidate uses the selected provider/);
	});

	it('lowestCost: cheapest worst-case cost first, unpriced last with a warning', () => {
		const plan = planRoute({ strategy: 'lowestCost', candidates }, ctx());
		expect(plan.ordered.map((c) => c.provider)).toEqual(['groq', 'openai', 'anthropic']);
		expect(plan.ordered[0].estimatedMaxCost).toBe(0.0002); // (1000*0.1 + 500*0.2) / 1e6
		expect(plan.warnings[0]).toMatch(/No price configured for anthropic\/c-1/);
	});

	it('lowestCost: requires Maximum Output Tokens (test 11)', () => {
		expect(() =>
			planRoute({ strategy: 'lowestCost', candidates }, ctx({ maxOutputTokens: undefined })),
		).toThrow(/Maximum Output Tokens/);
	});

	it('manual: puts the named candidate first, then priority order', () => {
		expect(order({ strategy: 'manual', manualTarget: 'groq', candidates })).toEqual([
			'groq:g-1',
			'anthropic:c-1',
			'openai:o-big',
		]);
		expect(() =>
			planRoute({ strategy: 'manual', manualTarget: 'openai:nope', candidates }, ctx()),
		).toThrow(/matches no available candidate/);
	});

	it('parseManualTarget keeps colons inside the model id', () => {
		expect(parseManualTarget(' openai:ft:base:org:id ')).toEqual({
			provider: 'openai',
			model: 'ft:base:org:id',
		});
		expect(parseManualTarget('anthropic')).toEqual({ provider: 'anthropic' });
	});

	it('max cost: skips candidates over the cap or without a price', () => {
		const plan = planRoute({ strategy: 'priority', candidates, maxEstimatedCost: 0.001 }, ctx());
		expect(plan.ordered.map((c) => c.provider)).toEqual(['groq']);
		expect(plan.skipped.map((s) => s.provider).sort()).toEqual(['anthropic', 'openai']);
	});

	it('max latency: skips slow measured candidates, keeps unmeasured ones', () => {
		const state: GatewayState = { latency: { 'openai:o-big': { ewmaMs: 9000, samples: 3 } } };
		const plan = planRoute(
			{ strategy: 'priority', candidates, maxLatencyMs: 2000 },
			ctx({}, state),
		);
		expect(plan.ordered.map((c) => c.provider)).toEqual(['anthropic', 'groq']);
		expect(plan.skipped[0].reason).toMatch(/9000 ms/);
	});

	it('fails when constraints exclude every candidate (test 11)', () => {
		expect(() =>
			planRoute({ strategy: 'priority', candidates, maxEstimatedCost: 0 }, ctx()),
		).toThrow(/Every candidate was excluded/);
	});

	it('ignores duplicate candidates with a warning and rejects empty models (test 11)', () => {
		const plan = planRoute(
			{ strategy: 'priority', candidates: [candidates[1], { ...candidates[1], priority: 5 }] },
			ctx(),
		);
		expect(plan.ordered).toHaveLength(1);
		expect(plan.warnings[0]).toMatch(/duplicate/);
		expect(() =>
			planRoute(
				{ strategy: 'priority', candidates: [{ provider: 'openai', model: ' ', priority: 1 }] },
				ctx(),
			),
		).toThrow(/has no model/);
	});
});
