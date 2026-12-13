import type { AIErrorCode } from '../errors/AIProviderError';
import { normalizeUnknownError } from '../errors/ErrorNormalizer';
import type { AIProvider } from '../providers/AIProvider';
import type { ProviderId } from '../types';

export type HealthStatus =
	| 'healthy'
	| 'auth_failed'
	| 'rate_limited'
	| 'quota_exceeded'
	| 'unavailable'
	| 'unreachable'
	| 'not_configured'
	| 'error';

export interface HealthResult {
	provider: ProviderId;
	status: HealthStatus;
	healthy: boolean;
	/** Round-trip time of the check call, or null when no call was made. */
	latencyMs: number | null;
	httpStatus: number | null;
	/** Number of generation models the key can list, when the call succeeded. */
	modelCount: number | null;
	errorCode: AIErrorCode | null;
	message: string | null;
	/**
	 * What was checked. A model-list call proves connectivity and that the key is accepted;
	 * it consumes no tokens and does not prove the account has generation quota left.
	 */
	checkedWith: 'model_list';
	checkedAt: string;
}

const STATUS_BY_CODE: Partial<Record<AIErrorCode, HealthStatus>> = {
	authentication: 'auth_failed',
	permission_denied: 'auth_failed',
	rate_limit: 'rate_limited',
	quota_exceeded: 'quota_exceeded',
	provider_unavailable: 'unavailable',
	timeout: 'unreachable',
	network: 'unreachable',
	missing_credentials: 'not_configured',
};

/** Check one provider. Never throws: every outcome is reported as a HealthResult. */
export async function checkProviderHealth(
	providerId: ProviderId,
	getProvider: (id: ProviderId) => AIProvider,
	timeoutMs: number,
	now: () => number = Date.now,
): Promise<HealthResult> {
	const base = {
		provider: providerId,
		checkedWith: 'model_list' as const,
		checkedAt: new Date(now()).toISOString(),
	};
	let provider: AIProvider | undefined;
	const started = now();
	try {
		provider = getProvider(providerId);
		const models = await provider.getModels(timeoutMs);
		return {
			...base,
			status: 'healthy',
			healthy: true,
			latencyMs: now() - started,
			httpStatus: 200,
			modelCount: models.length,
			errorCode: null,
			message: null,
		};
	} catch (error) {
		const normalized = provider
			? provider.normalizeError(error)
			: normalizeUnknownError(error, providerId);
		return {
			...base,
			status: STATUS_BY_CODE[normalized.code] ?? 'error',
			healthy: false,
			latencyMs: provider ? now() - started : null,
			httpStatus: normalized.httpStatus ?? null,
			modelCount: null,
			errorCode: normalized.code,
			message: normalized.message,
		};
	}
}
