import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { GatewayError } from '../core/errors/AIProviderError';
import type { ModelInfo } from '../core/types';
import type { ProviderSet } from './providers';
import { loadProviders } from './providers';

/** Run Model > Get Many for one item: one output item per model. */
export async function executeGetModels(
	context: IExecuteFunctions,
	itemIndex: number,
): Promise<{ models?: IDataObject[]; providers: ProviderSet; error?: unknown }> {
	const providerId = context.getNodeParameter('provider', itemIndex) as string;
	const providers = await loadProviders(context, [providerId], itemIndex);
	try {
		const provider = providers.getProvider(providerId);
		let models: ModelInfo[];
		try {
			models = await provider.getModels();
		} catch (error) {
			return { providers, error: new GatewayError(provider.normalizeError(error), []) };
		}
		const returnAll = context.getNodeParameter('returnAll', itemIndex, false) as boolean;
		const limit = returnAll
			? models.length
			: (context.getNodeParameter('limit', itemIndex, 50) as number);
		return {
			providers,
			models: models.slice(0, limit).map((model) => ({ provider: providerId, ...model })),
		};
	} catch (error) {
		return { providers, error };
	}
}
