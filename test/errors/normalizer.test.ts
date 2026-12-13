import { describe, expect, it } from 'vitest';
import { TransportError } from '../../nodes/AiGateway/core/http';
import {
	classifyHttpError,
	normalizeUnknownError,
	parseErrorBody,
	parseRetryAfter,
	redact,
} from '../../nodes/AiGateway/core/errors/ErrorNormalizer';
import type { AIErrorCode } from '../../nodes/AiGateway/core/errors/AIProviderError';
import type { ParsedErrorBody } from '../../nodes/AiGateway/core/errors/ErrorNormalizer';
import { fakeKey } from '../helpers/mockHttp';

describe('classifyHttpError', () => {
	it.each<[number, ParsedErrorBody, AIErrorCode]>([
		[401, {}, 'authentication'],
		[403, {}, 'permission_denied'],
		[404, {}, 'unsupported_model'],
		[402, {}, 'quota_exceeded'],
		[429, {}, 'rate_limit'],
		[429, { code: 'insufficient_quota' }, 'quota_exceeded'],
		[500, {}, 'provider_unavailable'],
		[529, {}, 'provider_unavailable'],
		[504, {}, 'timeout'],
		[400, { code: 'context_length_exceeded' }, 'context_length'],
		[400, { message: "This model's maximum context length is 8192 tokens" }, 'context_length'],
		[400, { code: 'model_not_found' }, 'unsupported_model'],
		[400, { reasons: ['API_KEY_INVALID'] }, 'authentication'],
		[422, {}, 'invalid_request'],
	])('HTTP %i %j -> %s', (status, parsed, expected) => {
		expect(classifyHttpError(status, parsed)).toBe(expected);
	});
});

describe('parseErrorBody', () => {
	it('reads OpenAI, Anthropic and Google envelopes', () => {
		expect(parseErrorBody({ error: { message: 'm', type: 't', code: 'c' } })).toMatchObject({
			message: 'm',
			type: 't',
			code: 'c',
		});
		expect(
			parseErrorBody({
				error: { code: 403, message: 'm', status: 'PERMISSION_DENIED', details: [{ reason: 'R' }] },
			}),
		).toEqual({
			message: 'm',
			type: 'PERMISSION_DENIED',
			code: '403',
			reasons: ['R'],
		});
	});

	it('ignores HTML error pages', () => {
		expect(parseErrorBody('<html><body>502 Bad Gateway</body></html>')).toEqual({});
	});
});

describe('redact', () => {
	it('removes known secrets and key-shaped strings', () => {
		const known = 'my-custom-proxy-secret-value';
		const anthropicKey = fakeKey('sk-ant-api03-');
		const googleKey = fakeKey('AIza');
		const text = `bad ${known}; ${anthropicKey}; ${googleKey}; Bearer abcdefghijklmnop`;
		const result = redact(text, [known]);
		for (const secret of [known, anthropicKey, googleKey, 'abcdefghijklmnop']) {
			expect(result).not.toContain(secret);
		}
	});
});

describe('parseRetryAfter', () => {
	it('reads seconds, milliseconds and HTTP dates', () => {
		expect(parseRetryAfter({ 'retry-after': '2' })).toBe(2000);
		expect(parseRetryAfter({ 'retry-after-ms': '150' })).toBe(150);
		const now = Date.parse('2026-12-13T10:00:00Z');
		expect(parseRetryAfter({ 'retry-after': 'Sun, 13 Dec 2026 10:00:05 GMT' }, () => now)).toBe(
			5000,
		);
		expect(parseRetryAfter({ 'retry-after': 'soon' })).toBeUndefined();
	});
});

describe('normalizeUnknownError', () => {
	it('maps transport failures and keeps only the message of unknown errors', () => {
		expect(normalizeUnknownError(new TransportError('timeout', 'ETIMEDOUT'), 'groq').code).toBe(
			'timeout',
		);
		expect(normalizeUnknownError(new TransportError('network', 'ECONNREFUSED'), 'groq').code).toBe(
			'network',
		);
		const unknown = normalizeUnknownError(
			Object.assign(new Error('boom'), { config: { headers: { Authorization: 'x' } } }),
			'groq',
		);
		expect(unknown.code).toBe('unknown');
		expect(JSON.stringify(unknown.toJSON())).not.toContain('Authorization');
	});
});
