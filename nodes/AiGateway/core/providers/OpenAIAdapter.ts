import type { ProviderConfig } from './AIProvider';
import { OpenAiCompatibleAdapter } from './OpenAiCompatibleAdapter';

export const OPENAI_DEFAULT_BASE_URL = 'https://api.openai.com/v1';

/**
 * OpenAI Chat Completions. Uses `max_completion_tokens` (OpenAI deprecated `max_tokens`,
 * which reasoning models do not accept). Some models reject non-default `temperature` /
 * `top_p`; the API reports that as a 400, normalized to `invalid_request` /
 * `unsupported_parameter`.
 */
export class OpenAIAdapter extends OpenAiCompatibleAdapter {
	constructor(config: ProviderConfig) {
		super(
			{
				id: 'openai',
				displayName: 'OpenAI',
				defaultBaseUrl: OPENAI_DEFAULT_BASE_URL,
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
