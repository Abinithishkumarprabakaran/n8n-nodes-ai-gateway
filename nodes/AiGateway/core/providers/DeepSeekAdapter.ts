import type { ProviderConfig } from './AIProvider';
import { OpenAiCompatibleAdapter } from './OpenAiCompatibleAdapter';

export const DEEPSEEK_DEFAULT_BASE_URL = 'https://api.deepseek.com';

/**
 * DeepSeek's OpenAI-format API. It documents `json_object` output only (no `json_schema`)
 * and uses `max_tokens`. In thinking mode DeepSeek ignores `temperature` and `top_p` rather
 * than rejecting them, so they are passed through.
 */
export class DeepSeekAdapter extends OpenAiCompatibleAdapter {
	constructor(config: ProviderConfig) {
		super(
			{
				id: 'deepseek',
				displayName: 'DeepSeek',
				defaultBaseUrl: DEEPSEEK_DEFAULT_BASE_URL,
				maxTokensField: 'max_tokens',
				capabilities: {
					temperature: true,
					topP: true,
					responseFormats: ['text', 'json_object'],
				},
			},
			config,
		);
	}
}
