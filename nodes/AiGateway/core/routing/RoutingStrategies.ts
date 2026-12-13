import { AIProviderError } from '../errors/AIProviderError';
import type { ProviderId } from '../types';
import type { CostEstimator } from '../usage/CostEstimator';
import type { GatewayState, LatencyTracker } from '../usage/LatencyTracker';

/**
 * How the first provider is picked. Every strategy produces a full ordered list; fallback
 * walks that list in order.
 *
 * - direct: one configured provider/model (the Generate operation).
 * - priority: ascending `priority`, ties in the order the rows were entered.
 * - roundRobin: the priority order rotated by one position per routed item, using a counter
 *   kept in workflow static data.
 * - singleProvider: only the rows of `targetProvider`, in priority order.
 * - lowestCost: ascending worst-case cost (estimated prompt tokens + full output allowance,
 *   at configured prices). Rows without a price go last.
 * - manual: the row matching `manualTarget` ("provider" or "provider:model") first, then the
 *   rest in priority order.
 */
export type RoutingStrategy =
	| 'direct'
	| 'priority'
	| 'roundRobin'
	| 'singleProvider'
	| 'lowestCost'
	| 'manual';

export interface CandidateInput {
	provider: ProviderId;
	model: string;
	/** Lower runs first. */
	priority: number;
}

export interface Candidate extends CandidateInput {
	/** Position in the configuration, used to break ties deterministically. */
	index: number;
	/** Worst-case cost used for cost routing and the cost cap, when computable. */
	estimatedMaxCost: number | null;
	/** Moving-average latency measured by this gateway, when available. */
	measuredLatencyMs: number | null;
}

export interface RoutingConfig {
	strategy: RoutingStrategy;
	candidates: CandidateInput[];
	targetProvider?: ProviderId;
	manualTarget?: string;
	/** Skip candidates whose worst-case cost estimate is above this. */
	maxEstimatedCost?: number;
	/** Skip candidates whose measured average latency is above this. */
	maxLatencyMs?: number;
}

export interface SkippedCandidate {
	provider: ProviderId;
	model: string;
	reason: string;
}

export interface RoutingPlan {
	ordered: Candidate[];
	skipped: SkippedCandidate[];
	warnings: string[];
}

export interface PlanContext {
	isKnownProvider: (id: ProviderId) => boolean;
	costs: CostEstimator;
	latency: LatencyTracker;
	state: GatewayState;
	promptTokenEstimate: number;
	maxOutputTokens?: number;
}

function routingError(message: string): AIProviderError {
	return new AIProviderError({ code: 'routing', message });
}

function byPriority(a: Candidate, b: Candidate): number {
	return a.priority - b.priority || a.index - b.index;
}

/** Parse "provider" or "provider:model". The model part may itself contain colons. */
export function parseManualTarget(target: string): { provider: string; model?: string } {
	const trimmed = target.trim();
	const separator = trimmed.indexOf(':');
	if (separator === -1) return { provider: trimmed };
	const model = trimmed.slice(separator + 1).trim();
	return { provider: trimmed.slice(0, separator).trim(), model: model || undefined };
}

/**
 * Validate the configuration and order the candidates. Throws an AIProviderError with code
 * 'routing' when no candidate can be called. Mutates `state.roundRobinCounter` for roundRobin.
 */
export function planRoute(config: RoutingConfig, ctx: PlanContext): RoutingPlan {
	const skipped: SkippedCandidate[] = [];
	const warnings: string[] = [];

	if (config.candidates.length === 0) {
		throw routingError('Add at least one provider and model to route to');
	}

	const needsCost = config.strategy === 'lowestCost' || config.maxEstimatedCost !== undefined;
	if (needsCost && ctx.maxOutputTokens === undefined) {
		throw routingError(
			"Cost routing needs 'Maximum Output Tokens' so the worst-case cost of each candidate can be estimated",
		);
	}

	// Normalize, validate and de-duplicate.
	let candidates: Candidate[] = [];
	const seen = new Set<string>();
	config.candidates.forEach((input, index) => {
		const provider = input.provider.trim();
		const model = input.model.trim();
		if (!ctx.isKnownProvider(provider)) {
			throw routingError(`Candidate ${index + 1} uses unknown provider "${provider}"`);
		}
		if (!model) throw routingError(`Candidate ${index + 1} (${provider}) has no model`);
		if (!Number.isFinite(input.priority)) {
			throw routingError(`Candidate ${index + 1} (${provider}) has an invalid priority`);
		}
		const key = `${provider}\u0000${model}`;
		if (seen.has(key)) {
			warnings.push(`Ignored duplicate candidate ${provider}/${model}`);
			return;
		}
		seen.add(key);
		candidates.push({
			provider,
			model,
			priority: input.priority,
			index,
			estimatedMaxCost:
				ctx.maxOutputTokens === undefined
					? null
					: ctx.costs.upperBound(provider, model, ctx.promptTokenEstimate, ctx.maxOutputTokens),
			measuredLatencyMs: ctx.latency.get(provider, model)?.ewmaMs ?? null,
		});
	});

	if (config.strategy === 'singleProvider') {
		const target = config.targetProvider?.trim();
		if (!target) throw routingError("Choose the provider for the 'Single Provider' strategy");
		candidates = candidates.filter((c) => c.provider === target);
		if (candidates.length === 0) {
			throw routingError(`No candidate uses the selected provider "${target}"`);
		}
	}

	// Constraints.
	candidates = candidates.filter((c) => {
		if (config.maxEstimatedCost !== undefined) {
			if (c.estimatedMaxCost === null) {
				skipped.push({ ...c, reason: 'no price configured, so the cost cap cannot be checked' });
				return false;
			}
			if (c.estimatedMaxCost > config.maxEstimatedCost) {
				skipped.push({
					...c,
					reason: `estimated worst-case cost ${c.estimatedMaxCost} is above the cap ${config.maxEstimatedCost}`,
				});
				return false;
			}
		}
		if (
			config.maxLatencyMs !== undefined &&
			c.measuredLatencyMs !== null &&
			c.measuredLatencyMs > config.maxLatencyMs
		) {
			skipped.push({
				...c,
				reason: `measured average latency ${c.measuredLatencyMs} ms is above the cap ${config.maxLatencyMs} ms`,
			});
			return false;
		}
		return true;
	});

	if (candidates.length === 0) {
		const reasons = skipped.map((s) => `${s.provider}/${s.model}: ${s.reason}`).join('; ');
		throw routingError(`Every candidate was excluded by the routing constraints (${reasons})`);
	}

	const ordered = orderCandidates(config, candidates, ctx.state, warnings);
	return {
		ordered,
		skipped: skipped.map(({ provider, model, reason }) => ({ provider, model, reason })),
		warnings,
	};
}

function orderCandidates(
	config: RoutingConfig,
	candidates: Candidate[],
	state: GatewayState,
	warnings: string[],
): Candidate[] {
	const prioritized = [...candidates].sort(byPriority);

	switch (config.strategy) {
		case 'direct':
		case 'priority':
		case 'singleProvider':
			return prioritized;

		case 'roundRobin': {
			const counter = state.roundRobinCounter ?? 0;
			state.roundRobinCounter = (counter + 1) % 1_000_000;
			const start = counter % prioritized.length;
			return [...prioritized.slice(start), ...prioritized.slice(0, start)];
		}

		case 'lowestCost': {
			const priced = prioritized.filter((c) => c.estimatedMaxCost !== null);
			const unpriced = prioritized.filter((c) => c.estimatedMaxCost === null);
			if (priced.length === 0) {
				throw routingError(
					"The 'Lowest Estimated Cost' strategy needs a price for at least one candidate under 'Model Pricing'",
				);
			}
			if (unpriced.length > 0) {
				warnings.push(
					`No price configured for ${unpriced.map((c) => `${c.provider}/${c.model}`).join(', ')}; tried after priced candidates`,
				);
			}
			priced.sort(
				(a, b) =>
					(a.estimatedMaxCost as number) - (b.estimatedMaxCost as number) || byPriority(a, b),
			);
			return [...priced, ...unpriced];
		}

		case 'manual': {
			const target = parseManualTarget(config.manualTarget ?? '');
			if (!target.provider) {
				throw routingError(
					"Set 'Route To' to a provider id, or provider:model, for manual routing",
				);
			}
			const match = prioritized.find(
				(c) =>
					c.provider === target.provider &&
					(target.model === undefined || c.model === target.model),
			);
			if (!match) {
				const valid = prioritized.map((c) => `${c.provider}:${c.model}`).join(', ');
				throw routingError(
					`'Route To' value "${config.manualTarget ?? ''}" matches no available candidate. Available: ${valid}`,
				);
			}
			return [match, ...prioritized.filter((c) => c !== match)];
		}
	}
}
