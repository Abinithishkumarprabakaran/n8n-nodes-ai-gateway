import type { INodePropertyOptions } from 'n8n-workflow';
import type { BuiltInProviderId } from '../core/providers';

/** Credential type that authenticates each provider. One credential per provider. */
export const CREDENTIAL_TYPES: Record<BuiltInProviderId, string> = {
	openai: 'aiGatewayOpenAiApi',
	anthropic: 'aiGatewayAnthropicApi',
	gemini: 'aiGatewayGeminiApi',
	groq: 'aiGatewayGroqApi',
	deepseek: 'aiGatewayDeepSeekApi',
};

export const CREDENTIAL_DISPLAY_NAMES: Record<BuiltInProviderId, string> = {
	openai: 'AI Gateway: OpenAI API',
	anthropic: 'AI Gateway: Anthropic API',
	gemini: 'AI Gateway: Google Gemini API',
	groq: 'AI Gateway: Groq API',
	deepseek: 'AI Gateway: DeepSeek API',
};

export const PROVIDER_OPTIONS: INodePropertyOptions[] = [
	{ name: 'Anthropic', value: 'anthropic' },
	{ name: 'DeepSeek', value: 'deepseek' },
	{ name: 'Google Gemini', value: 'gemini' },
	{ name: 'Groq', value: 'groq' },
	{ name: 'OpenAI', value: 'openai' },
];

export const DEFAULT_TIMEOUT_MS = 60_000;
