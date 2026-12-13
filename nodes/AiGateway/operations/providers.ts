import type { IExecuteFunctions, ILoadOptionsFunctions } from 'n8n-workflow';
import { AIProviderError } from '../core/errors/AIProviderError';
import type { AIProvider, BuiltInProviderId } from '../core/providers';
import { createDefaultRegistry, PROVIDER_IDS } from '../core/providers';
import type { ProviderConfig } from '../core/providers/AIProvider';
import { CREDENTIAL_DISPLAY_NAMES, CREDENTIAL_TYPES } from '../descriptions/shared';
import { createN8nHttpClient } from '../transport/n8nHttpClient';

export function isBuiltInProvider(id: string): id is BuiltInProviderId {
	return (PROVIDER_IDS as readonly string[]).includes(id);
}

export interface ProviderSet {
	getProvider: (id: string) => AIProvider;
	isKnownProvider: (id: string) => boolean;
	/** Configured API keys, used only to redact them from error output. */
	secrets: string[];
}

function asString(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

/**
 * Load the credentials of the given providers and build adapters bound to them. A provider
 * without a credential is not an error here: calling it raises `missing_credentials`.
 */
export async function loadProviders(
	context: IExecuteFunctions | ILoadOptionsFunctions,
	providerIds: string[],
	itemIndex?: number,
): Promise<ProviderSet> {
	const registry = createDefaultRegistry();
	const configs = new Map<string, ProviderConfig>();
	const loadFailures = new Map<string, string>();
	const secrets: string[] = [];

	for (const id of new Set(providerIds)) {
		if (!isBuiltInProvider(id)) continue;
		const credentialType = CREDENTIAL_TYPES[id];
		let credentials: Record<string, unknown>;
		try {
			credentials =
				itemIndex === undefined
					? await context.getCredentials(credentialType)
					: await (context as IExecuteFunctions).getCredentials(credentialType, itemIndex);
		} catch (error) {
			// Usually no credential is selected for this provider. Reported, with n8n's reason,
			// only if the provider is actually called.
			loadFailures.set(id, error instanceof Error ? error.message : String(error));
			continue;
		}
		const apiKey = asString(credentials.apiKey);
		if (apiKey) secrets.push(apiKey);

		const extraHeaders: Record<string, string> = {};
		if (id === 'openai') {
			const organization = asString(credentials.organizationId);
			const project = asString(credentials.projectId);
			if (organization) extraHeaders['OpenAI-Organization'] = organization;
			if (project) extraHeaders['OpenAI-Project'] = project;
		}
		configs.set(id, {
			http: createN8nHttpClient(context, credentialType),
			baseUrl: asString(credentials.baseUrl) || undefined,
			extraHeaders,
		});
	}

	return {
		secrets,
		isKnownProvider: (id) => registry.has(id),
		getProvider: (id) => {
			const config = configs.get(id);
			if (!config) {
				const credentialName = isBuiltInProvider(id) ? CREDENTIAL_DISPLAY_NAMES[id] : id;
				throw new AIProviderError({
					code: 'missing_credentials',
					message: `No usable credential for ${registry.displayName(id)}. Select an '${credentialName}' credential on this node${
						loadFailures.has(id) ? ` (${loadFailures.get(id)})` : ''
					}.`,
					provider: id,
				});
			}
			return registry.create(id, config);
		},
	};
}
