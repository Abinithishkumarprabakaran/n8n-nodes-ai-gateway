import type { IExecuteFunctions } from 'n8n-workflow';
import type { HealthResult } from '../core/health/HealthCheck';
import { checkProviderHealth } from '../core/health/HealthCheck';
import type { ProviderSet } from './providers';
import { loadProviders } from './providers';

/** Run Provider > Check Health for one item: one result per selected provider, in parallel. */
export async function executeHealthCheck(
	context: IExecuteFunctions,
	itemIndex: number,
): Promise<{ results: HealthResult[]; providers: ProviderSet }> {
	const raw = context.getNodeParameter('provider', itemIndex, []) as unknown;
	const providerIds = Array.isArray(raw) ? raw.map(String) : [String(raw)];
	const timeoutMs = context.getNodeParameter('timeout', itemIndex, 15_000) as number;
	const providers = await loadProviders(context, providerIds, itemIndex);
	const results = await Promise.all(
		providerIds.map((id) => checkProviderHealth(id, providers.getProvider, timeoutMs)),
	);
	return { results, providers };
}
