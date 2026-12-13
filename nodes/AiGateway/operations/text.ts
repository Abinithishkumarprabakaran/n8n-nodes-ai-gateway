import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { jsonParse, sleep } from 'n8n-workflow';
import { AIProviderError } from '../core/errors/AIProviderError';
import type { AIErrorCode } from '../core/errors/AIProviderError';
import { DEFAULT_FALLBACK_ON } from '../core/routing/FallbackManager';
import type { UnsupportedParameterPolicy } from '../core/routing/ParameterSupport';
import type { TimeoutHandling } from '../core/routing/RetryManager';
import type { GatewayResult, RouteInput } from '../core/routing/RoutingEngine';
import { RoutingEngine } from '../core/routing/RoutingEngine';
import type { CandidateInput, RoutingStrategy } from '../core/routing/RoutingStrategies';
import type { AIRequest, ModelPrice, ResponseFormat } from '../core/types';
import { CostEstimator } from '../core/usage/CostEstimator';
import type { GatewayState } from '../core/usage/LatencyTracker';
import { DEFAULT_TIMEOUT_MS } from '../descriptions/shared';
import type { ProviderSet } from './providers';
import { loadProviders } from './providers';

interface TextOptions {
	includeRawResponse?: boolean;
	jsonSchema?: string | IDataObject;
	jsonSchemaName?: string;
	jsonSchemaStrict?: boolean;
	maxOutputTokens?: number;
	pricing?: { price?: IDataObject[] };
	responseFormat?: ResponseFormat;
	temperature?: number;
	timeout?: number;
	topP?: number;
	unsupportedParameters?: UnsupportedParameterPolicy;
}

interface ResilienceOptions {
	enableFallback?: boolean;
	fallbackOn?: AIErrorCode[];
	initialBackoffMs?: number;
	jitter?: boolean;
	maxBackoffMs?: number;
	maxRetries?: number;
	maxTotalAttempts?: number;
	timeoutHandling?: TimeoutHandling;
}

interface Constraints {
	maxEstimatedCost?: number;
	maxLatencyMs?: number;
}

function configError(message: string): AIProviderError {
	return new AIProviderError({ code: 'routing', message });
}

function readPrices(options: TextOptions): ModelPrice[] {
	return (options.pricing?.price ?? []).map((row) => {
		const cached = Number(row.cachedInputPerMillion ?? 0);
		return {
			provider: String(row.provider ?? ''),
			model: String(row.model ?? '*').trim() || '*',
			inputPerMillion: Number(row.inputPerMillion ?? 0),
			outputPerMillion: Number(row.outputPerMillion ?? 0),
			cachedInputPerMillion: cached > 0 ? cached : undefined,
			currency: String(row.currency ?? 'USD').trim() || 'USD',
		};
	});
}

function readJsonSchema(value: TextOptions['jsonSchema']): Record<string, unknown> {
	const schema =
		typeof value === 'string'
			? jsonParse<unknown>(value, { errorMessage: "'JSON Schema' is not valid JSON" })
			: value;
	if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
		throw configError("'JSON Schema' must be a JSON object");
	}
	return schema as Record<string, unknown>;
}

/** Build the provider-neutral request (minus the model) from the node parameters. */
function readRequest(context: IExecuteFunctions, itemIndex: number, options: TextOptions) {
	const prompt = (context.getNodeParameter('prompt', itemIndex, '') as string).trim();
	if (!prompt) throw configError("'Prompt' is empty");
	const systemPrompt = (context.getNodeParameter('systemPrompt', itemIndex, '') as string).trim();

	const responseFormat = options.responseFormat ?? 'text';
	const request: Omit<AIRequest, 'model'> = {
		userPrompt: prompt,
		systemPrompt: systemPrompt || undefined,
		responseFormat,
		timeoutMs: options.timeout ?? DEFAULT_TIMEOUT_MS,
	};
	if (options.temperature !== undefined) request.temperature = options.temperature;
	if (options.topP !== undefined) request.topP = options.topP;
	if (options.maxOutputTokens !== undefined) request.maxOutputTokens = options.maxOutputTokens;
	if (responseFormat === 'json_schema') {
		if (options.jsonSchema === undefined) {
			throw configError("Add the 'JSON Schema' option when 'Response Format' is 'JSON Schema'");
		}
		request.jsonSchema = readJsonSchema(options.jsonSchema);
		request.jsonSchemaName = options.jsonSchemaName || 'response';
		request.jsonSchemaStrict = options.jsonSchemaStrict ?? true;
	}
	return request;
}

function readCandidates(context: IExecuteFunctions, itemIndex: number): CandidateInput[] {
	const rows = context.getNodeParameter('candidates.candidate', itemIndex, []) as IDataObject[];
	return rows.map((row) => ({
		provider: String(row.provider ?? ''),
		model: String(row.model ?? ''),
		priority: Number(row.priority ?? 1),
	}));
}

function asArray(value: unknown): string[] {
	if (Array.isArray(value)) return value.map(String);
	return typeof value === 'string' && value ? [value] : [];
}

/** Run Text > Generate or Text > Route for one item. */
export async function executeText(
	context: IExecuteFunctions,
	operation: 'generate' | 'route',
	itemIndex: number,
	state: GatewayState,
): Promise<{ result?: GatewayResult; providers: ProviderSet; error?: unknown }> {
	const providerParam = context.getNodeParameter('provider', itemIndex) as unknown;
	const selected = asArray(providerParam);
	const providers = await loadProviders(context, selected, itemIndex);

	try {
		const options = context.getNodeParameter('options', itemIndex, {}) as TextOptions;
		const resilience = context.getNodeParameter('resilience', itemIndex, {}) as ResilienceOptions;
		const request = readRequest(context, itemIndex, options);

		let strategy: RoutingStrategy = 'direct';
		let candidates: CandidateInput[];
		let constraints: Constraints = {};
		let targetProvider: string | undefined;
		let manualTarget: string | undefined;

		if (operation === 'generate') {
			const model = (
				context.getNodeParameter('model', itemIndex, '', { extractValue: true }) as string
			).trim();
			if (!model) throw configError("Choose a 'Model'");
			candidates = [{ provider: selected[0] ?? '', model, priority: 1 }];
		} else {
			strategy = context.getNodeParameter('routingStrategy', itemIndex) as RoutingStrategy;
			candidates = readCandidates(context, itemIndex);
			constraints = context.getNodeParameter('constraints', itemIndex, {}) as Constraints;
			if (strategy === 'singleProvider') {
				targetProvider = context.getNodeParameter('targetProvider', itemIndex) as string;
			}
			if (strategy === 'manual') {
				manualTarget = context.getNodeParameter('manualTarget', itemIndex) as string;
			}
			const notSelected = [...new Set(candidates.map((c) => c.provider))].filter(
				(p) => !selected.includes(p),
			);
			if (notSelected.length > 0) {
				throw configError(
					`Candidates use ${notSelected.join(', ')}, which ${notSelected.length > 1 ? 'are' : 'is'} not selected under 'Providers'. Select ${notSelected.length > 1 ? 'them' : 'it'} and add the credential.`,
				);
			}
		}

		const routeInput: RouteInput = {
			request,
			routing: {
				strategy,
				candidates,
				targetProvider,
				manualTarget,
				maxEstimatedCost: constraints.maxEstimatedCost,
				maxLatencyMs: constraints.maxLatencyMs,
			},
			retry: {
				maxRetries: resilience.maxRetries ?? 2,
				initialBackoffMs: resilience.initialBackoffMs ?? 1000,
				maxBackoffMs: resilience.maxBackoffMs ?? 30_000,
				jitter: resilience.jitter ?? true,
				timeoutHandling:
					resilience.timeoutHandling ?? (operation === 'generate' ? 'fail' : 'fallback'),
			},
			fallback: {
				enabled: operation === 'route' && (resilience.enableFallback ?? true),
				fallbackOn: resilience.fallbackOn ?? DEFAULT_FALLBACK_ON,
				timeoutHandling: resilience.timeoutHandling ?? 'fallback',
			},
			unsupportedParameters: options.unsupportedParameters ?? 'drop',
			maxTotalAttempts: resilience.maxTotalAttempts ?? 10,
		};

		const engine = new RoutingEngine({
			getProvider: providers.getProvider,
			isKnownProvider: providers.isKnownProvider,
			sleep,
			now: Date.now,
			costs: new CostEstimator(readPrices(options)),
			state,
		});
		const result = await engine.route(routeInput, options.includeRawResponse ?? false);
		return { result, providers };
	} catch (error) {
		// Returned, not thrown: the node converts it with the provider secrets in hand.
		return { providers, error };
	}
}
