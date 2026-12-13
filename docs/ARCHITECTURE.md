# Architecture

The package has two layers.

1. **Core** (`nodes/AiGateway/core/`): plain TypeScript with **no n8n imports**. It holds the provider adapters, error normalization, routing, retries, fallback, usage and health checks. It talks to the network only through an injected `HttpClient`, and it reads time only through injected `now` and `sleep` functions. That makes all of it testable with scripted HTTP and a fake clock.
2. **n8n layer**: the node class, the parameter descriptions, the credentials, and the glue between n8n's APIs and the core.

```text
nodes/AiGateway/
├── AiGateway.node.ts          node class: properties, credentials, execute()
├── AiGateway.node.json        codex: categories, aliases, docs links
├── descriptions/              n8n parameter definitions (UI only, no logic)
├── methods/listSearch.ts      model dropdown (Model "From List")
├── operations/
│   ├── text.ts                Generate and Route: reads parameters, builds RouteInput, runs the engine
│   ├── model.ts               Model → Get Many
│   ├── health.ts              Provider → Check Health
│   ├── providers.ts           loads credentials, builds adapters, collects secrets for redaction
│   └── errors.ts              redaction of outputs, NodeApiError / NodeOperationError mapping
├── transport/n8nHttpClient.ts HttpClient implemented with httpRequestWithAuthentication
└── core/
    ├── types.ts               AIRequest, ProviderGenerateResult, TokenUsage, ModelPrice …
    ├── http.ts                HttpClient contract, TransportError (timeout | network)
    ├── errors/                AIProviderError, GatewayError, ErrorNormalizer (classify, redact)
    ├── providers/             AIProvider interface, registry, BaseAdapter, five adapters
    ├── routing/               RoutingStrategies, RetryManager, FallbackManager,
    │                          ParameterSupport, StructuredOutput, RoutingEngine
    ├── usage/                 CostEstimator, LatencyTracker
    └── health/HealthCheck.ts
credentials/                   one credential type per provider
test/                          Vitest; mocked HTTP only
```

## Request flow (Text → Route)

1. `AiGateway.execute()` loops over input items. It reads the workflow static data (`getWorkflowStaticData('node')`) once, as the `GatewayState` that holds the round-robin counter and the latency averages.
2. `operations/text.ts` reads the parameters into an `AIRequest` and a `RouteInput`: candidates, strategy, retry policy, fallback policy and constraints. It checks that every candidate's provider is selected under **Providers**, so a credential is shown for it.
3. `operations/providers.ts` loads the credential of each selected provider. A credential that fails to load is recorded and not thrown at this point. The error surfaces as `missing_credentials` only if routing actually reaches that provider, so a missing backup credential does not break a working primary.
4. `RoutingEngine.route()`:
   1. **Plan** (`RoutingStrategies.planRoute`):
      - Validate the candidates and remove duplicates.
      - Apply the single-provider filter and the cost and latency constraints. Every skipped candidate is recorded with a reason.
      - Order what remains by the strategy.
   2. **Try candidates in order** (`tryCandidate`):
      - `ParameterSupport.prepareRequest` adapts the request to the adapter's declared `capabilities`: it drops or downgrades unsupported parameters, or fails, according to the policy.
      - The adapter's `generate()` is called. Its errors are normalized to an `AIProviderError` with one `AIErrorCode`.
      - `RetryManager` decides whether to retry and how long to wait, honouring `Retry-After`. `FallbackManager` decides whether a failed candidate leads on to the next one.
      - Every call is appended to the attempt log, and `maxTotalAttempts` is checked before each one.
   3. **Build the `GatewayResult`**: text, parsed structured output (`StructuredOutput`), usage plus cost estimate (`CostEstimator`), routing metadata and timings. A successful call's latency is fed into `LatencyTracker` as an exponentially weighted moving average.
5. On failure the engine throws a `GatewayError` carrying the last error and every attempt. `operations/errors.ts` turns it into one of two things:
   - a redacted `{ success: false, … }` item, when Continue On Fail is on;
   - a `NodeApiError` (provider-side failures) or a `NodeOperationError` (configuration failures).

**Text → Generate** goes through the same engine with strategy `direct`, a single candidate and fallback disabled, so retries, normalization and the output format are identical.

## Provider abstraction

```ts
interface AIProvider {
  readonly id: ProviderId;
  readonly displayName: string;
  readonly capabilities: ProviderCapabilities; // temperature, topP, responseFormats
  generate(request: AIRequest): Promise<ProviderGenerateResult>;
  validateCredentials(timeoutMs?: number): Promise<boolean>;
  getModels(timeoutMs?: number): Promise<ModelInfo[]>;
  normalizeError(error: unknown, model?: string): AIProviderError;
}
```

`ProviderRegistry` maps provider IDs to factories, and `createDefaultRegistry()` registers the five built-in adapters. The routing engine only ever calls `getProvider(id)` and `isKnownProvider(id)`, so it never names a provider.

`BaseAdapter` holds the shared plumbing:

- base-URL handling;
- `send()`, which throws a classified error on any non-2xx status;
- error normalization;
- model-list-based credential validation;
- small parsing helpers.

`OpenAiCompatibleAdapter` implements the Chat Completions shape once. OpenAI, Groq and DeepSeek are thin specs over it, differing in:

- default base URL;
- `max_completion_tokens` vs `max_tokens`;
- supported response formats.

Anthropic and Gemini have their own adapters, because their request, response and usage shapes differ.

## Adding a provider

1. **Adapter.** Write `core/providers/<Name>Adapter.ts`. Extend `OpenAiCompatibleAdapter` if the API really is OpenAI-compatible; otherwise extend `BaseAdapter`. Declare `capabilities` honestly: the parameter layer relies on them to avoid sending parameters the provider rejects.
2. **Error classification.** Map the provider's error envelope and any special status codes. Put generic rules in `ErrorNormalizer.classifyHttpError` and provider quirks in the adapter.
3. **Registration.** Register the adapter in `core/providers/index.ts` and add its ID to `PROVIDER_IDS`.
4. **Credential.** Add `credentials/AiGateway<Name>Api.credentials.ts` with a password-type `apiKey`, `authenticate`, and a `test` request that costs no tokens. List it in `package.json` under `n8n.credentials`.
5. **Wiring.** Add the credential to `CREDENTIAL_TYPES`, `CREDENTIAL_DISPLAY_NAMES` and `PROVIDER_OPTIONS` (`descriptions/shared.ts`). Add an entry in the node's `credentials` list, shown with `displayOptions: { show: { provider: ['<id>'] } }`.
6. **Redaction.** If the provider's keys have a recognizable prefix, add a pattern to `SECRET_PATTERNS` in `ErrorNormalizer.ts`.
7. **Tests.** Write `test/providers/<name>.test.ts` covering a successful request (body, headers, URL), usage mapping, at least the 401, 429 and 5xx classifications, a malformed response, and the model list.
8. **Docs.** Add a row to the README's provider table, and to its credential table.

Do not list a provider as supported until steps 1–7 are done.

## Design decisions

- **No runtime dependencies, no `setTimeout`, no environment or file-system access.** These follow n8n's community-node rules. Waits go through `sleep` from `n8n-workflow`. HTTP goes through `httpRequestWithAuthentication`, so n8n injects the credential and the key never passes through node code as a header the node builds.
- **One credential type per provider**, each shown only when its provider is selected, so a workflow asks only for the keys it uses. The conditions are mutually exclusive, which satisfies the `single-credential-per-node` lint rule.
- **Normalized error codes before policy.** Retry and fallback decisions depend only on the `AIErrorCode`, never on raw HTTP details. That keeps the policies provider-agnostic and testable.
- **Quota exhaustion is not a rate limit.** Some providers return HTTP 429 for both, distinguished by an error code such as `insufficient_quota`. Quota exhaustion is permanent for the request, so it is not retried, but it does fall back by default.
- **Ambiguous timeouts** are a separate policy (`fail | fallback | retry`), because repeating a call that may already have completed can double the bill.
- **No fabricated data.**
  - Token counts come only from provider responses, and fields the provider does not report are `null`.
  - Cost comes only from user-entered prices.
  - A health check reports only what its model-list call observed.
  - Latency routing uses only measured averages.
- **Refusals are results, not errors.** A refusal is a valid answer. It is reported in `response.refusal` with `finishReason: "content_filter"` and never triggers a retry.
- **Redaction at the boundary.**
  - The core redacts the messages it builds.
  - The n8n layer deep-redacts every emitted item and error body. It also redacts against the actual configured keys, not only against patterns.
  - Error bodies are built from normalized fields, never from the raw HTTP error object.
- **Bounded loops.** Each candidate is tried once, retries are capped at 10, total attempts at 50, and the backoff ceiling is 300 s. All are enforced in `sanitizeRetryPolicy` and `RETRY_LIMITS`, whatever the UI sends.

## Testing

`test/helpers/mockHttp.ts` provides `scriptedHttp()`. It is an `HttpClient` that answers with a fixed sequence of responses or transport errors, records every request, and fails the test on any unexpected extra call. Engine tests inject a fake clock and a fake `sleep`, so backoff behaviour is checked exactly and instantly.

`test/node/AiGateway.node.test.ts` runs the real `AiGateway.execute()` against a minimal fake `IExecuteFunctions`. That checks parameter reading, credential handling, redaction in `NodeApiError`, and Continue On Fail. No test touches the network.
