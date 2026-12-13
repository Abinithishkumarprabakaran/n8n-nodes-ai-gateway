import type { ProviderId } from '../types';

export interface LatencyStat {
	/** Exponentially weighted moving average of successful call durations. */
	ewmaMs: number;
	samples: number;
}

/**
 * State the gateway keeps between executions. The n8n node passes the node's workflow static
 * data, which n8n persists for production (active) executions only; manual test runs start
 * from empty state each time.
 */
export interface GatewayState {
	roundRobinCounter?: number;
	latency?: Record<string, LatencyStat>;
}

/** Weight of the newest sample in the moving average. */
const ALPHA = 0.3;

/** Keeps per provider/model latency measured from this gateway's own successful calls. */
export class LatencyTracker {
	constructor(private readonly state: GatewayState) {}

	private static key(provider: ProviderId, model: string): string {
		return `${provider}:${model}`;
	}

	record(provider: ProviderId, model: string, latencyMs: number): void {
		const latency = (this.state.latency ??= {});
		const key = LatencyTracker.key(provider, model);
		const previous = latency[key];
		latency[key] = previous
			? {
					ewmaMs: Math.round(ALPHA * latencyMs + (1 - ALPHA) * previous.ewmaMs),
					samples: previous.samples + 1,
				}
			: { ewmaMs: Math.round(latencyMs), samples: 1 };
	}

	/** Measured latency, or null when this provider/model has not completed a call yet. */
	get(provider: ProviderId, model: string): LatencyStat | null {
		return this.state.latency?.[LatencyTracker.key(provider, model)] ?? null;
	}
}
