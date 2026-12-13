import { describe, expect, it } from 'vitest';
import { AIProviderError, GatewayError } from '../../nodes/AiGateway/core/errors/AIProviderError';
import type { HttpClient } from '../../nodes/AiGateway/core/http';
import { TransportError } from '../../nodes/AiGateway/core/http';
import { createDefaultRegistry } from '../../nodes/AiGateway/core/providers';
import { DEFAULT_FALLBACK_ON } from '../../nodes/AiGateway/core/routing/FallbackManager';
import type { RouteInput } from '../../nodes/AiGateway/core/routing/RoutingEngine';
import { RoutingEngine } from '../../nodes/AiGateway/core/routing/RoutingEngine';
import { CostEstimator } from '../../nodes/AiGateway/core/usage/CostEstimator';
import type { GatewayState } from '../../nodes/AiGateway/core/usage/LatencyTracker';
import { anthropicMessage, httpError, ok, openAiChat, scriptedHttp } from '../helpers/mockHttp';

const overloaded = () =>
	httpError(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
const serverError = () => httpError(503, { error: { message: 'Service unavailable' } });

function setup(httpByProvider: Record<string, HttpClient>, state: GatewayState = {}) {
	const registry = createDefaultRegistry();
	const sleeps: number[] = [];
	let clock = 0;
	const engine = new RoutingEngine({
		getProvider: (id) => {
			const http = httpByProvider[id];
			if (!http) {
				throw new AIProviderError({
					code: 'missing_credentials',
					message: `No credential for ${id}`,
					provider: id,
				});
			}
			return registry.create(id, { http });
		},
		isKnownProvider: (id) => registry.has(id),
		sleep: async (ms) => {
			sleeps.push(ms);
			clock += ms;
		},
		now: () => (clock += 10),
		random: () => 1,
		costs: new CostEstimator([
			{ provider: 'openai', model: '*', inputPerMillion: 1, outputPerMillion: 4, currency: 'USD' },
		]),
		state,
	});
	return { engine, sleeps };
}

function input(overrides: Partial<RouteInput> = {}): RouteInput {
	return {
		request: { userPrompt: 'Hello', responseFormat: 'text', timeoutMs: 5000, maxOutputTokens: 100 },
		routing: {
			strategy: 'priority',
			candidates: [
				{ provider: 'anthropic', model: 'claude-test', priority: 1 },
				{ provider: 'openai', model: 'gpt-test', priority: 2 },
			],
		},
		retry: {
			maxRetries: 2,
			initialBackoffMs: 100,
			maxBackoffMs: 1000,
			jitter: false,
			timeoutHandling: 'fallback',
		},
		fallback: { enabled: true, fallbackOn: DEFAULT_FALLBACK_ON, timeoutHandling: 'fallback' },
		unsupportedParameters: 'drop',
		maxTotalAttempts: 10,
		...overrides,
	};
}

async function routeError(engine: RoutingEngine, routeInput: RouteInput): Promise<GatewayError> {
	let caught: unknown;
	try {
		await engine.route(routeInput);
	} catch (error) {
		caught = error;
	}
	if (caught instanceof GatewayError) return caught;
	throw new Error(`expected route() to fail with a GatewayError, got ${String(caught)}`);
}

describe('RoutingEngine', () => {
	it('falls back to the next provider after retries are used up (test 9)', async () => {
		const anthropic = scriptedHttp(overloaded(), overloaded(), overloaded());
		const openai = scriptedHttp(ok(openAiChat('From OpenAI')));
		const { engine, sleeps } = setup({ anthropic: anthropic.http, openai: openai.http });

		const result = await engine.route(input());

		expect(result.response.text).toBe('From OpenAI');
		expect(result.routing).toMatchObject({
			strategy: 'priority',
			attempts: 4,
			retries: 2,
			fallbackUsed: true,
			originalProvider: 'anthropic',
			finalProvider: 'openai',
			finalModel: 'gpt-test',
		});
		expect(result.routing.attemptLog.map((a) => a.errorCode)).toEqual([
			'provider_unavailable',
			'provider_unavailable',
			'provider_unavailable',
			null,
		]);
		expect(sleeps).toEqual([100, 200]); // exponential backoff between the three Anthropic attempts
	});

	it('reports usage and an estimated cost from configured prices (test 14)', async () => {
		const openai = scriptedHttp(ok(openAiChat('ok')));
		const { engine } = setup({ openai: openai.http });
		const result = await engine.route(
			input({
				routing: {
					strategy: 'direct',
					candidates: [{ provider: 'openai', model: 'gpt-test', priority: 1 }],
				},
			}),
		);
		// (12 - 4 cached) * 1 + 4 cached * 1 (no cached price) + 30 * 4 = 132 per million
		expect(result.usage).toMatchObject({
			inputTokens: 12,
			outputTokens: 30,
			estimatedCost: 0.000132,
			currency: 'USD',
			basis: 'configured_pricing',
		});
		expect(result.routing.fallbackUsed).toBe(false);
	});

	it('gives up after retries on every candidate, with every attempt recorded (test 10)', async () => {
		const anthropic = scriptedHttp(serverError(), serverError(), serverError());
		const openai = scriptedHttp(serverError(), serverError(), serverError());
		const { engine } = setup({ anthropic: anthropic.http, openai: openai.http });

		const error = await routeError(engine, input());

		expect(error.lastError.code).toBe('provider_unavailable');
		expect(error.attempts).toHaveLength(6);
		expect(error.message).toMatch(/all 2 candidate\(s\) failed/);
	});

	it('never exceeds the total attempt cap', async () => {
		const anthropic = scriptedHttp(serverError(), serverError(), serverError());
		const openai = scriptedHttp(serverError());
		const { engine } = setup({ anthropic: anthropic.http, openai: openai.http });

		const error = await routeError(engine, input({ maxTotalAttempts: 4 }));

		expect(error.attempts).toHaveLength(4);
		expect(error.message).toMatch(/maximum of 4 attempts/);
	});

	it('does not repeat a timed-out call by default, but falls back (test 8)', async () => {
		const anthropic = scriptedHttp(new TransportError('timeout', 'ETIMEDOUT'));
		const openai = scriptedHttp(ok(openAiChat('ok')));
		const { engine } = setup({ anthropic: anthropic.http, openai: openai.http });

		const result = await engine.route(input());

		expect(anthropic.requests).toHaveLength(1);
		expect(result.routing.attemptLog[0]).toMatchObject({ errorCode: 'timeout', backoffMs: null });
		expect(result.provider).toBe('openai');
	});

	it("stops after a timeout when 'On Timeout' is 'Stop' (test 8)", async () => {
		const anthropic = scriptedHttp(new TransportError('timeout', 'ETIMEDOUT'));
		const { engine } = setup({ anthropic: anthropic.http, openai: scriptedHttp().http });

		const error = await routeError(
			engine,
			input({
				retry: {
					maxRetries: 2,
					initialBackoffMs: 0,
					maxBackoffMs: 0,
					jitter: false,
					timeoutHandling: 'fail',
				},
				fallback: { enabled: true, fallbackOn: DEFAULT_FALLBACK_ON, timeoutHandling: 'fail' },
			}),
		);
		expect(error.lastError.code).toBe('timeout');
		expect(error.attempts).toHaveLength(1);
	});

	it("retries a timeout when 'On Timeout' is 'Retry'", async () => {
		const anthropic = scriptedHttp(
			new TransportError('timeout', 'ETIMEDOUT'),
			ok(anthropicMessage('second try')),
		);
		const { engine } = setup({ anthropic: anthropic.http });
		const result = await engine.route(
			input({
				retry: {
					maxRetries: 2,
					initialBackoffMs: 0,
					maxBackoffMs: 0,
					jitter: false,
					timeoutHandling: 'retry',
				},
			}),
		);
		expect(result.response.text).toBe('second try');
		expect(result.routing.retries).toBe(1);
	});

	it('neither retries nor falls back on an invalid request', async () => {
		const anthropic = scriptedHttp(
			httpError(400, {
				type: 'error',
				error: { type: 'invalid_request_error', message: 'messages: bad' },
			}),
		);
		const openai = scriptedHttp();
		const { engine } = setup({ anthropic: anthropic.http, openai: openai.http });

		const error = await routeError(engine, input());
		expect(error.lastError.code).toBe('invalid_request');
		expect(anthropic.requests).toHaveLength(1);
		expect(openai.requests).toHaveLength(0);
	});

	it('does not fall back on an authentication failure unless the policy allows it', async () => {
		const unauthorized = () =>
			httpError(401, {
				type: 'error',
				error: { type: 'authentication_error', message: 'invalid x-api-key' },
			});

		const strict = setup({
			anthropic: scriptedHttp(unauthorized()).http,
			openai: scriptedHttp().http,
		});
		expect((await routeError(strict.engine, input())).lastError.code).toBe('authentication');

		const lenient = setup({
			anthropic: scriptedHttp(unauthorized()).http,
			openai: scriptedHttp(ok(openAiChat('ok'))).http,
		});
		const result = await lenient.engine.route(
			input({
				fallback: { enabled: true, fallbackOn: ['authentication'], timeoutHandling: 'fallback' },
			}),
		);
		expect(result.provider).toBe('openai');
	});

	it('falls back at once when Retry-After is longer than the maximum backoff (test 7)', async () => {
		const anthropic = scriptedHttp(
			httpError(
				429,
				{ type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } },
				{ 'retry-after': '60' },
			),
		);
		const openai = scriptedHttp(ok(openAiChat('ok')));
		const { engine, sleeps } = setup({ anthropic: anthropic.http, openai: openai.http });

		const result = await engine.route(input());

		expect(anthropic.requests).toHaveLength(1);
		expect(sleeps).toEqual([]);
		expect(result.routing.attemptLog[0]).toMatchObject({
			errorCode: 'rate_limit',
			httpStatus: 429,
		});
	});

	it('waits for Retry-After when it is within the maximum backoff', async () => {
		const anthropic = scriptedHttp(
			httpError(
				429,
				{ type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } },
				{ 'retry-after': '0.5' },
			),
			ok(anthropicMessage('ok')),
		);
		const { engine, sleeps } = setup({ anthropic: anthropic.http });
		await engine.route(input());
		expect(sleeps).toEqual([500]);
	});

	it('fails fast with missing_credentials and does not fall back (test 12)', async () => {
		const openai = scriptedHttp();
		const { engine } = setup({ openai: openai.http });

		const error = await routeError(engine, input());

		expect(error.lastError.code).toBe('missing_credentials');
		expect(error.attempts[0]).toMatchObject({
			provider: 'anthropic',
			errorCode: 'missing_credentials',
			latencyMs: 0,
		});
		expect(openai.requests).toHaveLength(0);
	});

	it('rejects an invalid routing configuration before any call (test 11)', async () => {
		const { engine } = setup({});
		const empty = await routeError(
			engine,
			input({ routing: { strategy: 'priority', candidates: [] } }),
		);
		expect(empty.lastError.code).toBe('routing');
		expect(empty.attempts).toHaveLength(0);

		const unknown = await routeError(
			engine,
			input({
				routing: {
					strategy: 'priority',
					candidates: [{ provider: 'mistral', model: 'm', priority: 1 }],
				},
			}),
		);
		expect(unknown.lastError.message).toMatch(/unknown provider "mistral"/);
	});

	it('drops parameters a provider does not accept and warns (test 16)', async () => {
		const anthropic = scriptedHttp(ok(anthropicMessage('ok')));
		const { engine } = setup({ anthropic: anthropic.http });

		const result = await engine.route(
			input({
				request: {
					userPrompt: 'Hi',
					responseFormat: 'text',
					timeoutMs: 5000,
					maxOutputTokens: 50,
					temperature: 0.1,
					topP: 0.9,
				},
			}),
		);

		const body = anthropic.requests[0].body as Record<string, unknown>;
		expect(body).not.toHaveProperty('temperature');
		expect(body).not.toHaveProperty('top_p');
		expect(result.warnings.join(' ')).toMatch(/does not support temperature, top P/);
	});

	it("stops before calling when unsupported parameters are set to 'error' (test 16)", async () => {
		const anthropic = scriptedHttp();
		const { engine } = setup({ anthropic: anthropic.http, openai: scriptedHttp().http });

		const error = await routeError(
			engine,
			input({
				request: { userPrompt: 'Hi', responseFormat: 'text', timeoutMs: 5000, temperature: 0.1 },
				unsupportedParameters: 'error',
			}),
		);
		expect(error.lastError.code).toBe('unsupported_parameter');
		expect(anthropic.requests).toHaveLength(0);
	});

	it('downgrades JSON Schema to JSON mode for DeepSeek (test 16)', async () => {
		const deepseek = scriptedHttp(ok(openAiChat('{"ok":true}')));
		const { engine } = setup({ deepseek: deepseek.http });

		const result = await engine.route(
			input({
				request: {
					userPrompt: 'Return JSON',
					responseFormat: 'json_schema',
					jsonSchema: { type: 'object' },
					timeoutMs: 5000,
				},
				routing: {
					strategy: 'direct',
					candidates: [{ provider: 'deepseek', model: 'ds', priority: 1 }],
				},
			}),
		);

		expect((deepseek.requests[0].body as Record<string, unknown>).response_format).toEqual({
			type: 'json_object',
		});
		expect(result.response.structuredOutput).toEqual({ ok: true });
		expect(result.warnings.join(' ')).toMatch(/used "json_object"/);
	});

	it('treats invalid JSON output as malformed and can fall back on it (test 15)', async () => {
		const anthropic = scriptedHttp(ok(anthropicMessage('not json')));
		const openai = scriptedHttp(ok(openAiChat('```json\n{"a":1}\n```')));
		const { engine } = setup({ anthropic: anthropic.http, openai: openai.http });

		const result = await engine.route(
			input({
				request: {
					userPrompt: 'JSON please',
					responseFormat: 'json_schema',
					jsonSchema: { type: 'object' },
					timeoutMs: 5000,
					maxOutputTokens: 100,
				},
				fallback: {
					enabled: true,
					fallbackOn: ['malformed_response'],
					timeoutHandling: 'fallback',
				},
			}),
		);
		expect(result.routing.attemptLog[0].errorCode).toBe('malformed_response');
		expect(result.response.structuredOutput).toEqual({ a: 1 });
	});

	it('records latency for later routing decisions', async () => {
		const state: GatewayState = {};
		const { engine } = setup({ openai: scriptedHttp(ok(openAiChat('ok'))).http }, state);
		await engine.route(
			input({
				routing: {
					strategy: 'direct',
					candidates: [{ provider: 'openai', model: 'gpt-test', priority: 1 }],
				},
			}),
		);
		expect(state.latency?.['openai:gpt-test']).toMatchObject({ samples: 1 });
	});
});
