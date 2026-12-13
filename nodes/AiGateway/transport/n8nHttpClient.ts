import type {
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IN8nHttpFullResponse,
} from 'n8n-workflow';
import type { HttpClient, HttpResponse } from '../core/http';
import { TransportError } from '../core/http';

const TIMEOUT_CODES = new Set([
	'ECONNABORTED',
	'ETIMEDOUT',
	'ESOCKETTIMEDOUT',
	'UND_ERR_HEADERS_TIMEOUT',
]);
const NETWORK_CODES = new Set([
	'ECONNREFUSED',
	'ECONNRESET',
	'ENOTFOUND',
	'EAI_AGAIN',
	'EHOSTUNREACH',
	'ENETUNREACH',
	'EPIPE',
	'ERR_NETWORK',
	'UND_ERR_SOCKET',
]);

function lowerCaseHeaders(headers: unknown): Record<string, string> {
	const result: Record<string, string> = {};
	if (headers && typeof headers === 'object') {
		for (const [name, value] of Object.entries(headers as Record<string, unknown>)) {
			if (value === undefined || value === null) continue;
			result[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
		}
	}
	return result;
}

function parseBody(body: unknown): unknown {
	if (typeof body !== 'string') return body;
	const trimmed = body.trim();
	if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return body;
	try {
		return JSON.parse(trimmed) as unknown;
	} catch {
		return body;
	}
}

/**
 * Classify a thrown request error. Only connection-level failures become TransportErrors;
 * anything unrecognised is returned unchanged so it is reported as `unknown` and never retried.
 */
function classifyRequestError(error: unknown): unknown {
	const record = (error ?? {}) as { code?: unknown; message?: unknown; cause?: { code?: unknown } };
	const code = typeof record.code === 'string' ? record.code : String(record.cause?.code ?? '');
	const message = typeof record.message === 'string' ? record.message : '';
	if (TIMEOUT_CODES.has(code) || /\btimeout\b|timed out/i.test(message)) {
		return new TransportError('timeout', code || 'request timed out');
	}
	if (NETWORK_CODES.has(code)) return new TransportError('network', code);
	return error;
}

/**
 * The adapters' HttpClient on top of n8n's `httpRequestWithAuthentication`: n8n adds the
 * provider's API key from the credential, so the key never passes through gateway code.
 * Every HTTP status is returned (not thrown) so the adapters can normalize provider errors.
 */
export function createN8nHttpClient(
	context: IExecuteFunctions | ILoadOptionsFunctions,
	credentialType: string,
): HttpClient {
	return async (request): Promise<HttpResponse> => {
		const options: IHttpRequestOptions = {
			method: request.method as IHttpRequestMethods,
			url: request.url,
			headers: request.headers,
			json: true,
			timeout: request.timeoutMs,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
		};
		if (request.body !== undefined) options.body = request.body as IHttpRequestOptions['body'];

		let response: IN8nHttpFullResponse;
		try {
			response = (await context.helpers.httpRequestWithAuthentication.call(
				context,
				credentialType,
				options,
			)) as IN8nHttpFullResponse;
		} catch (error) {
			// Rethrown as a TransportError (or unchanged) for the adapter to normalize; the
			// node wraps the final error in NodeApiError/NodeOperationError.
			throw classifyRequestError(error);
		}
		return {
			status: response.statusCode,
			headers: lowerCaseHeaders(response.headers),
			body: parseBody(response.body),
		};
	};
}
