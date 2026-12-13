import { AIProviderError } from '../errors/AIProviderError';
import type { ProviderId } from '../types';
import type { AIProvider, ProviderConfig, ProviderFactory } from './AIProvider';

interface Registration {
	displayName: string;
	factory: ProviderFactory;
}

/**
 * Maps provider ids to adapter factories. The n8n node and the tests build adapters through
 * this, so a new provider is one `register` call plus its credential and UI option.
 */
export class ProviderRegistry {
	private readonly registrations = new Map<ProviderId, Registration>();

	register(id: ProviderId, displayName: string, factory: ProviderFactory): this {
		if (this.registrations.has(id)) {
			throw new Error(`Provider "${id}" is already registered`);
		}
		this.registrations.set(id, { displayName, factory });
		return this;
	}

	has(id: ProviderId): boolean {
		return this.registrations.has(id);
	}

	ids(): ProviderId[] {
		return [...this.registrations.keys()];
	}

	displayName(id: ProviderId): string {
		return this.registrations.get(id)?.displayName ?? id;
	}

	create(id: ProviderId, config: ProviderConfig): AIProvider {
		const registration = this.registrations.get(id);
		if (!registration) {
			throw new AIProviderError({
				code: 'routing',
				message: `Unknown provider "${id}". Registered providers: ${this.ids().join(', ')}`,
				provider: id,
			});
		}
		return registration.factory(config);
	}
}
