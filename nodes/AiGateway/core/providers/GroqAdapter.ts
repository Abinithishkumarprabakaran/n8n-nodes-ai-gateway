import type { ProviderConfig } from './AIProvider';
import { OpenAiCompatibleAdapter } from './OpenAiCompatibleAdapter';

export const GROQ_DEFAULT_BASE_URL = 'https://api.groq.com/openai/v1';

/**
 * Groq's OpenAI-compatible API. `json_schema` output is only available on some Groq models;
 * other models answer such a request with a 400, which is not retried.
 */
export class GroqAdapter extends OpenAiCompatibleAdapter {
	constructor(config: ProviderConfig) {
		super(
			{
				id: 'groq',
				displayName: 'Groq',
				defaultBaseUrl: GROQ_DEFAULT_BASE_URL,
				maxTokensField: 'max_completion_tokens',
				capabilities: {
					temperature: true,
					topP: true,
					responseFormats: ['text', 'json_object', 'json_schema'],
				},
			},
			config,
		);
	}
}
