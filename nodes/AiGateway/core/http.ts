/**
 * The HTTP contract the adapters depend on. The n8n layer implements it with
 * `httpRequestWithAuthentication`, so authentication headers are added by n8n's credential
 * system and never pass through adapter code. Tests implement it with canned responses.
 */

export interface HttpRequest {
	method: 'GET' | 'POST';
	url: string;
	headers?: Record<string, string>;
	body?: unknown;
	timeoutMs: number;
}

export interface HttpResponse {
	status: number;
	/** Header names are lower-cased by the client implementation. */
	headers: Record<string, string>;
	/** Parsed JSON when the response was JSON, otherwise the raw text. */
	body: unknown;
}

/**
 * A request that produced no HTTP response. `timeout` means the client gave up waiting: the
 * provider may still have processed (and billed) the request.
 */
export class TransportError extends Error {
	constructor(
		readonly kind: 'timeout' | 'network',
		message: string,
	) {
		super(message);
		this.name = 'TransportError';
	}
}

/**
 * Sends one request. Implementations must resolve for every HTTP status (including 4xx/5xx)
 * and reject only with a TransportError when no response arrived.
 */
export type HttpClient = (request: HttpRequest) => Promise<HttpResponse>;

/** Join a base URL and a path without doubling or dropping the slash. */
export function joinUrl(baseUrl: string, path: string): string {
	return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}
