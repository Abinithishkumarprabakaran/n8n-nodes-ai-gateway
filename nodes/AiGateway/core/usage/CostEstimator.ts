import type { CostEstimate, ModelPrice, ProviderId, TokenUsage } from '../types';

/** Model value in a price row that applies to every model of that provider. */
export const ANY_MODEL = '*';

/**
 * Rough prompt size used only to rank and filter candidates before any call is made:
 * about 4 characters per token for English text. Real counts come from provider usage data.
 */
export function estimatePromptTokens(...texts: Array<string | undefined>): number {
	const chars = texts.reduce((total, text) => total + (text?.length ?? 0), 0);
	return Math.ceil(chars / 4);
}

function round(value: number): number {
	return Math.round(value * 1e8) / 1e8;
}

/**
 * Prices come only from the workflow's configuration: the package ships no price list,
 * because provider prices change and a stale built-in table would produce wrong numbers.
 */
export class CostEstimator {
	constructor(private readonly prices: ModelPrice[]) {}

	/** Exact provider+model row first, then the provider's '*' row. */
	findPrice(provider: ProviderId, model: string): ModelPrice | undefined {
		return (
			this.prices.find((p) => p.provider === provider && p.model === model) ??
			this.prices.find((p) => p.provider === provider && p.model === ANY_MODEL)
		);
	}

	/** Cost of a finished call from the token counts the provider reported. */
	estimate(provider: ProviderId, model: string, usage: TokenUsage): CostEstimate {
		const price = this.findPrice(provider, model);
		if (!price) return { estimatedCost: null, currency: null, basis: 'no_pricing_configured' };
		if (usage.inputTokens === null || usage.outputTokens === null) {
			return { estimatedCost: null, currency: price.currency, basis: 'usage_not_reported' };
		}
		const cached = Math.min(usage.cachedInputTokens ?? 0, usage.inputTokens);
		const cachedPrice = price.cachedInputPerMillion ?? price.inputPerMillion;
		const cost =
			((usage.inputTokens - cached) * price.inputPerMillion +
				cached * cachedPrice +
				usage.outputTokens * price.outputPerMillion) /
			1_000_000;
		return { estimatedCost: round(cost), currency: price.currency, basis: 'configured_pricing' };
	}

	/**
	 * Worst-case cost of a call before it is made: the estimated prompt plus the full output
	 * allowance. Used for the lowest-cost strategy and the maximum-cost filter. Null when the
	 * candidate has no configured price.
	 */
	upperBound(
		provider: ProviderId,
		model: string,
		promptTokens: number,
		maxOutputTokens: number,
	): number | null {
		const price = this.findPrice(provider, model);
		if (!price) return null;
		return round(
			(promptTokens * price.inputPerMillion + maxOutputTokens * price.outputPerMillion) / 1_000_000,
		);
	}
}
