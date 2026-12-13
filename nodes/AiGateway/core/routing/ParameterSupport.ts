import { AIProviderError } from '../errors/AIProviderError';
import type { AIRequest, ProviderCapabilities, ProviderId } from '../types';

/**
 * What to do with a parameter the chosen provider does not accept:
 * - error: fail before calling the provider (code `unsupported_parameter`).
 * - drop: call without it and add a warning to the output.
 */
export type UnsupportedParameterPolicy = 'error' | 'drop';

export interface PreparedRequest {
	request: AIRequest;
	warnings: string[];
}

/**
 * Check a request against an adapter's declared capabilities before sending it. A provider
 * receives only parameters it accepts, so routing across providers does not turn a valid
 * request into a 400 on one of them.
 */
export function prepareRequest(
	request: AIRequest,
	capabilities: ProviderCapabilities,
	policy: UnsupportedParameterPolicy,
	provider: ProviderId,
): PreparedRequest {
	const prepared: AIRequest = { ...request };
	const warnings: string[] = [];
	const issues: string[] = [];

	if (prepared.temperature !== undefined && !capabilities.temperature) {
		issues.push('temperature');
		delete prepared.temperature;
	}
	if (prepared.topP !== undefined && !capabilities.topP) {
		issues.push('top P');
		delete prepared.topP;
	}

	if (!capabilities.responseFormats.includes(prepared.responseFormat)) {
		issues.push(`response format "${prepared.responseFormat}"`);
		// Keep JSON output when the provider offers plain JSON mode but not schemas.
		const downgrade =
			prepared.responseFormat === 'json_schema' &&
			capabilities.responseFormats.includes('json_object')
				? 'json_object'
				: 'text';
		if (policy === 'drop') {
			warnings.push(
				`${provider} does not support response format "${prepared.responseFormat}"; used "${downgrade}" instead`,
			);
		}
		prepared.responseFormat = downgrade;
		delete prepared.jsonSchema;
		delete prepared.jsonSchemaName;
		delete prepared.jsonSchemaStrict;
	}

	if (issues.length === 0) return { request: prepared, warnings };

	if (policy === 'error') {
		throw new AIProviderError({
			code: 'unsupported_parameter',
			message: `${provider} does not support: ${issues.join(', ')}. Remove them, or set 'Unsupported Parameters' to 'Drop and Warn'`,
			provider,
			model: request.model,
		});
	}
	const dropped = issues.filter((issue) => !issue.startsWith('response format'));
	if (dropped.length > 0) {
		warnings.push(
			`${provider} does not support ${dropped.join(', ')}; sent the request without it`,
		);
	}
	return { request: prepared, warnings };
}
