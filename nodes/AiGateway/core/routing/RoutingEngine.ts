import type { AttemptRecord } from '../errors/AIProviderError';
import { AIProviderError, GatewayError } from '../errors/AIProviderError';
import type { AIProvider } from '../providers/AIProvider';
import type {
	AIRequest,
	CostEstimate,
	FinishReason,
	ProviderGenerateResult,
	ProviderId,
	TokenUsage,
} from '../types';
import type { CostEstimator } from '../usage/CostEstimator';
import { estimatePromptTokens } from '../usage/CostEstimator';
import type { GatewayState } from '../usage/LatencyTracker';
import { LatencyTracker } from '../usage/LatencyTracker';
import type { FallbackPolicy } from './FallbackManager';
import { shouldFallback } from './FallbackManager';
import type { UnsupportedParameterPolicy } from './ParameterSupport';
import { prepareRequest } from './ParameterSupport';
import type { RetryPolicy } from './RetryManager';
import { backoffDelay, isRetryable, RETRY_LIMITS, sanitizeRetryPolicy } from './RetryManager';
import type {
	Candidate,
	RoutingConfig,
	RoutingPlan,
	RoutingStrategy,
	SkippedCandidate,
} from './RoutingStrategies';
import { planRoute } from './RoutingStrategies';
import { parseStructuredOutput } from './StructuredOutput';

/**
 * Everything the engine needs from the outside world, injected so the engine has no
 * dependency on n8n, timers or real HTTP.
 */
export interface EngineDependencies {
	/**
	 * Return the adapter for a provider. Throw an AIProviderError with code
	 * 'missing_credentials' when the provider has no credential attached.
	 */
	getProvider: (id: ProviderId) => AIProvider;
	isKnownProvider: (id: ProviderId) => boolean;
	sleep: (ms: number) => Promise<void>;
	now: () => number;
	random?: () => number;
	costs: CostEstimator;
	state: GatewayState;
}

export interface RouteInput {
	/** The request without a model: the model comes from the chosen candidate. */
	request: Omit<AIRequest, 'model'>;
	routing: RoutingConfig;
	retry: RetryPolicy;
	fallback: FallbackPolicy;
	unsupportedParameters: UnsupportedParameterPolicy;
	/** Cap on provider calls across all candidates and retries for one item. */
	maxTotalAttempts: number;
}

export interface GatewayUsage extends TokenUsage, CostEstimate {}

/** The normalized result of one routed request. */
export interface GatewayResult {
	success: true;
	provider: ProviderId;
	model: string;
	/** Model name the provider reported serving the request with, if it differs or is set. */
	reportedModel: string | null;
	response: {
		text: string;
		structuredOutput: unknown;
		refusal: string | null;
		finishReason: FinishReason;
		rawFinishReason: string | null;
	};
	usage: GatewayUsage;
	routing: {
		strategy: RoutingStrategy;
		/** Provider calls made, including failed ones. */
		attempts: number;
		/** Calls that repeated a failed call on the same candidate. */
		retries: number;
		fallbackUsed: boolean;
		originalProvider: ProviderId;
		originalModel: string;
		finalProvider: ProviderId;
		finalModel: string;
		attemptLog: AttemptRecord[];
		skippedCandidates: SkippedCandidate[];
	};
	performance: {
		/** Duration of the successful provider call. */
		latencyMs: number;
		/** Wall time for the whole routed request, including failed attempts and waits. */
		totalDurationMs: number;
	};
	warnings: string[];
	requestId: string | null;
	/** The provider's parsed response body; only set when requested. */
	rawResponse?: unknown;
}

export class RoutingEngine {
	private readonly latency: LatencyTracker;

	constructor(private readonly deps: EngineDependencies) {
		this.latency = new LatencyTracker(deps.state);
	}

	/**
	 * Plan the route, then call candidates in order. Retries a candidate only for transient
	 * errors, falls back only for errors the policy allows, and never makes more than
	 * `maxTotalAttempts` calls. Throws a GatewayError carrying every attempt on failure.
	 */
	async route(input: RouteInput, includeRawResponse = false): Promise<GatewayResult> {
		const startedAt = this.deps.now();
		const retry = sanitizeRetryPolicy(input.retry);
		const maxTotalAttempts = Math.min(
			RETRY_LIMITS.maxTotalAttempts,
			Math.max(1, Math.floor(input.maxTotalAttempts) || 1),
		);

		const plan = this.plan(input);
		if (plan instanceof AIProviderError) throw new GatewayError(plan, []);

		const candidates = input.fallback.enabled ? plan.ordered : plan.ordered.slice(0, 1);
		const attemptLog: AttemptRecord[] = [];
		let lastError: AIProviderError | undefined;

		for (const candidate of candidates) {
			if (attemptLog.length >= maxTotalAttempts) break;

			const outcome = await this.tryCandidate(
				candidate,
				input,
				retry,
				maxTotalAttempts,
				attemptLog,
			);
			if (outcome.kind === 'success') {
				return this.buildResult(
					candidate,
					outcome,
					input,
					plan.ordered[0],
					attemptLog,
					plan.skipped,
					[...plan.warnings, ...outcome.warnings],
					startedAt,
					includeRawResponse,
				);
			}
			lastError = outcome.error;
			if (!shouldFallback(outcome.error, input.fallback)) {
				throw new GatewayError(outcome.error, attemptLog);
			}
		}

		const reason =
			attemptLog.length >= maxTotalAttempts
				? `stopped after the maximum of ${maxTotalAttempts} attempts`
				: `all ${candidates.length} candidate(s) failed`;
		const final =
			lastError ??
			new AIProviderError({ code: 'routing', message: 'No candidate could be called' });
		throw new GatewayError(
			final,
			attemptLog,
			`Routing failed: ${reason}. Last error: ${final.message}`,
		);
	}

	/** Plan the route, returning the error instead of throwing so the caller decides. */
	private plan(input: RouteInput): RoutingPlan | AIProviderError {
		try {
			return planRoute(input.routing, {
				isKnownProvider: this.deps.isKnownProvider,
				costs: this.deps.costs,
				latency: this.latency,
				state: this.deps.state,
				promptTokenEstimate: estimatePromptTokens(
					input.request.systemPrompt,
					input.request.userPrompt,
				),
				maxOutputTokens: input.request.maxOutputTokens,
			});
		} catch (error) {
			return this.asProviderError(error);
		}
	}

	private async tryCandidate(
		candidate: Candidate,
		input: RouteInput,
		retry: RetryPolicy,
		maxTotalAttempts: number,
		attemptLog: AttemptRecord[],
	): Promise<
		| {
				kind: 'success';
				result: ProviderGenerateResult;
				structured: unknown;
				latencyMs: number;
				warnings: string[];
		  }
		| { kind: 'error'; error: AIProviderError }
	> {
		const { provider: providerId, model } = candidate;
		const record = (entry: Omit<AttemptRecord, 'provider' | 'model'>) =>
			attemptLog.push({ provider: providerId, model, ...entry });

		let provider: AIProvider;
		let request: AIRequest;
		let warnings: string[];
		try {
			provider = this.deps.getProvider(providerId);
			const prepared = prepareRequest(
				{ ...input.request, model },
				provider.capabilities,
				input.unsupportedParameters,
				providerId,
			);
			request = prepared.request;
			warnings = prepared.warnings;
		} catch (error) {
			// Configuration problems: recorded as an attempt that never reached the provider.
			const normalized = this.asProviderError(error, providerId, model);
			record(this.errorEntry(1, normalized, 0, null));
			return { kind: 'error', error: normalized };
		}

		for (let attempt = 1; attempt <= retry.maxRetries + 1; attempt++) {
			if (attemptLog.length >= maxTotalAttempts) break;
			const started = this.deps.now();
			try {
				const result = await provider.generate(request);
				const structured = parseStructuredOutput(result, request.responseFormat, providerId, model);
				const latencyMs = this.deps.now() - started;
				record({
					attempt,
					outcome: 'success',
					errorCode: null,
					errorMessage: null,
					httpStatus: null,
					latencyMs,
					backoffMs: null,
					requestId: result.requestId,
				});
				this.latency.record(providerId, model, latencyMs);
				return {
					kind: 'success',
					result,
					structured,
					latencyMs,
					warnings: [...warnings, ...result.warnings],
				};
			} catch (error) {
				const normalized = provider.normalizeError(error, model);
				const latencyMs = this.deps.now() - started;
				const canRetry =
					attempt <= retry.maxRetries &&
					attemptLog.length + 1 < maxTotalAttempts &&
					isRetryable(normalized, retry);
				const delay = canRetry
					? backoffDelay(attempt - 1, retry, normalized.retryAfterMs, this.deps.random)
					: null;
				record(this.errorEntry(attempt, normalized, latencyMs, delay));
				if (delay === null) return { kind: 'error', error: normalized };
				if (delay > 0) await this.deps.sleep(delay);
			}
		}
		// Only reached when the total-attempt cap cut the retries short.
		const last = attemptLog[attemptLog.length - 1];
		return {
			kind: 'error',
			error: new AIProviderError({
				code: last?.errorCode ?? 'unknown',
				message: last?.errorMessage ?? 'Attempt limit reached',
				provider: providerId,
				model,
			}),
		};
	}

	private errorEntry(
		attempt: number,
		error: AIProviderError,
		latencyMs: number,
		backoffMs: number | null,
	): Omit<AttemptRecord, 'provider' | 'model'> {
		return {
			attempt,
			outcome: 'error',
			errorCode: error.code,
			errorMessage: error.message,
			httpStatus: error.httpStatus ?? null,
			latencyMs,
			backoffMs,
			requestId: error.requestId ?? null,
		};
	}

	private asProviderError(error: unknown, provider?: ProviderId, model?: string): AIProviderError {
		if (error instanceof AIProviderError) return error;
		return new AIProviderError({
			code: 'unknown',
			message: error instanceof Error ? error.message : String(error),
			provider,
			model,
		});
	}

	private buildResult(
		candidate: Candidate,
		outcome: { result: ProviderGenerateResult; structured: unknown; latencyMs: number },
		input: RouteInput,
		first: Candidate,
		attemptLog: AttemptRecord[],
		skipped: SkippedCandidate[],
		warnings: string[],
		startedAt: number,
		includeRawResponse: boolean,
	): GatewayResult {
		const { result } = outcome;
		const distinctCandidates = new Set(attemptLog.map((a) => `${a.provider}\u0000${a.model}`)).size;
		const gatewayResult: GatewayResult = {
			success: true,
			provider: candidate.provider,
			model: candidate.model,
			reportedModel: result.reportedModel,
			response: {
				text: result.text,
				structuredOutput: outcome.structured,
				refusal: result.refusal,
				finishReason: result.finishReason,
				rawFinishReason: result.rawFinishReason,
			},
			usage: {
				...result.usage,
				...this.deps.costs.estimate(candidate.provider, candidate.model, result.usage),
			},
			routing: {
				strategy: input.routing.strategy,
				attempts: attemptLog.length,
				retries: attemptLog.length - distinctCandidates,
				fallbackUsed: candidate !== first,
				originalProvider: first.provider,
				originalModel: first.model,
				finalProvider: candidate.provider,
				finalModel: candidate.model,
				attemptLog,
				skippedCandidates: skipped,
			},
			performance: {
				latencyMs: outcome.latencyMs,
				totalDurationMs: this.deps.now() - startedAt,
			},
			warnings,
			requestId: result.requestId,
		};
		if (includeRawResponse) gatewayResult.rawResponse = result.raw;
		return gatewayResult;
	}
}
