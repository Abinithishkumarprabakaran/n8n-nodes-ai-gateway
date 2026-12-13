import { AnthropicAdapter } from './AnthropicAdapter';
import { DeepSeekAdapter } from './DeepSeekAdapter';
import { GeminiAdapter } from './GeminiAdapter';
import { GroqAdapter } from './GroqAdapter';
import { OpenAIAdapter } from './OpenAIAdapter';
import { ProviderRegistry } from './ProviderRegistry';

/** Ids of the providers implemented in this package. */
export const PROVIDER_IDS = ['openai', 'anthropic', 'gemini', 'groq', 'deepseek'] as const;
export type BuiltInProviderId = (typeof PROVIDER_IDS)[number];

/** A registry with every built-in adapter. Build a fresh one per execution; it is cheap. */
export function createDefaultRegistry(): ProviderRegistry {
	return new ProviderRegistry()
		.register('openai', 'OpenAI', (config) => new OpenAIAdapter(config))
		.register('anthropic', 'Anthropic', (config) => new AnthropicAdapter(config))
		.register('gemini', 'Google Gemini', (config) => new GeminiAdapter(config))
		.register('groq', 'Groq', (config) => new GroqAdapter(config))
		.register('deepseek', 'DeepSeek', (config) => new DeepSeekAdapter(config));
}

export type { AIProvider, ProviderConfig, ProviderFactory } from './AIProvider';
export { ProviderRegistry } from './ProviderRegistry';
