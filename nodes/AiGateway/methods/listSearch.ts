import type { ILoadOptionsFunctions, INodeListSearchResult } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { loadProviders } from '../operations/providers';

/** Model picker for the Generate operation: the selected provider's model list. */
export async function searchModels(
	this: ILoadOptionsFunctions,
	filter?: string,
): Promise<INodeListSearchResult> {
	const providerId = this.getCurrentNodeParameter('provider') as string;
	const providers = await loadProviders(this, [providerId]);
	let models;
	try {
		models = await providers.getProvider(providerId).getModels();
	} catch (error) {
		throw new NodeOperationError(
			this.getNode(),
			error instanceof Error ? error.message : 'Could not load the model list',
			{ description: "Enter the model ID with the 'ID' mode instead." },
		);
	}
	const query = filter?.trim().toLowerCase() ?? '';
	return {
		results: models
			.filter(
				(m) =>
					!query ||
					m.id.toLowerCase().includes(query) ||
					(m.displayName ?? '').toLowerCase().includes(query),
			)
			.map((m) => ({
				name: m.displayName && m.displayName !== m.id ? `${m.displayName} (${m.id})` : m.id,
				value: m.id,
			})),
	};
}
