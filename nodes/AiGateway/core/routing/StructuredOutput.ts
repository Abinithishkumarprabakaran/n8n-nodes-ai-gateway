import { AIProviderError } from '../errors/AIProviderError';
import type { ProviderGenerateResult, ProviderId, ResponseFormat } from '../types';

/** Strip one surrounding Markdown code fence, which some models add around JSON. */
function stripFence(text: string): string {
	const match = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/i.exec(text.trim());
	return match ? match[1] : text.trim();
}

/**
 * Parse JSON output when a JSON response format was requested. Returns null for text output
 * and for refusals. Throws `malformed_response` when JSON was requested but not returned, so
 * downstream nodes never receive a silently wrong shape.
 */
export function parseStructuredOutput(
	result: ProviderGenerateResult,
	format: ResponseFormat,
	provider: ProviderId,
	model: string,
): unknown {
	if (format === 'text' || result.finishReason === 'content_filter') return null;
	const fail = (reason: string) =>
		new AIProviderError({
			code: 'malformed_response',
			message: `${provider} did not return valid JSON: ${reason}`,
			provider,
			model,
		});
	if (result.finishReason === 'length') {
		throw fail("the output was cut off at 'Maximum Output Tokens'");
	}
	const text = stripFence(result.text);
	if (!text) throw fail('the response was empty');
	try {
		return JSON.parse(text) as unknown;
	} catch {
		throw fail('the response text is not parseable JSON');
	}
}
