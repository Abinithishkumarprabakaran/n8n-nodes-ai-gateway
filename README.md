# n8n-nodes-llm-router

An **AI Gateway** node for [n8n](https://n8n.io). It sends a prompt to OpenAI, Anthropic, Google Gemini, Groq or DeepSeek through one interface and returns one standard response shape, whichever provider answered.

On top of a single call it adds:

- **Routing** across several provider and model candidates: priority, round robin, single provider, lowest estimated cost, or manual.
- **Retries** with exponential backoff and jitter, for transient errors only.
- **Automatic fallback** to the next candidate. You choose which errors trigger it.
- **Provider health checks** and **model listing**.
- **Token usage and cost estimates**, based on prices you configure.

> **Package name.** The package is published as `n8n-nodes-llm-router`. `n8n-nodes-ai-gateway` was already taken, and npm rejected `n8n-nodes-llm-gateway` as too similar to an existing package. The node is still called **AI Gateway** in the n8n editor. Version 0.1.0 was published only as `@nithishkumarak/n8n-nodes-llm-gateway`, which is retired; install `n8n-nodes-llm-router` instead.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/sustainable-use-license/) workflow automation platform.

- [Installation](#installation)
- [Supported providers](#supported-providers)
- [Credentials](#credentials)
- [Operations](#operations)
- [Routing](#routing)
- [Retries, fallback and timeouts](#retries-fallback-and-timeouts)
- [Usage and cost tracking](#usage-and-cost-tracking)
- [Output format](#output-format)
- [Error handling](#error-handling)
- [Examples](#examples)
- [Security](#security)
- [Limitations](#limitations)
- [Development](#development)
- [Roadmap](#roadmap)
- [License](#license)

## Installation

Follow n8n's [community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) and enter `n8n-nodes-llm-router` as the package name.

This is an **unverified** community node: it can be installed on self-hosted n8n but is not offered on n8n Cloud. [docs/VERIFICATION_CHECKLIST.md](docs/VERIFICATION_CHECKLIST.md) explains why.

Compatibility: built and tested against `n8n-workflow` 3.5 with `@n8n/node-cli` 1.5. It has no runtime dependencies.

## Supported providers

| Provider | API used | Temperature / Top P | JSON object | JSON Schema | Notes |
|---|---|---|---|---|---|
| OpenAI | Chat Completions (`/v1/chat/completions`) | Yes | Yes | Yes (`strict` optional) | Sends `max_completion_tokens`. Optional organization and project headers. |
| Anthropic | Messages (`/v1/messages`), API version `2026-10-21` | **No.** That API version rejects them; see [Unsupported parameters](#unsupported-parameters). | No | Yes (`output_config.format`) | `max_tokens` is required; 4096 is sent when you set none, with a warning. |
| Google Gemini | `generateContent` (`/v1beta`) | Yes | Yes | Yes (`responseJsonSchema`) | Thought parts are left out of the text; thought tokens count as output. |
| Groq | OpenAI-compatible (`/openai/v1`) | Yes | Yes | Only on the models Groq supports it for | HTTP 498 (flex capacity) is treated as provider unavailable. |
| DeepSeek | OpenAI-compatible | Yes | Yes | **No** | Sends `max_tokens`. HTTP 402 (insufficient balance) is treated as quota exhausted. |

Every provider is implemented as an adapter and covered by mocked tests: request mapping, response parsing, usage mapping and error classification. **None has been tested against the live API from this repository**; see [Limitations](#limitations).

Models are not hard-coded. Pick one from the list the provider returns for your key, or type its ID.

## Credentials

Create one credential for each provider you use. All five are API-key credentials stored by n8n's credential system:

| Credential | Fields | Sent as |
|---|---|---|
| AI Gateway: OpenAI API | API Key, Organization ID (optional), Project ID (optional), Base URL | `Authorization: Bearer …` |
| AI Gateway: Anthropic API | API Key, Base URL | `x-api-key` |
| AI Gateway: Google Gemini API | API Key, Base URL | `x-goog-api-key` |
| AI Gateway: Groq API | API Key, Base URL | `Authorization: Bearer …` |
| AI Gateway: DeepSeek API | API Key, Base URL | `Authorization: Bearer …` |

Get a key from each provider's console. Each credential has a **Test** button that calls the provider's model-list endpoint; that call uses no tokens.

**Base URL** defaults to the provider's public API. Change it only for a compatible proxy or a regional endpoint.

The node shows a credential field for each provider you select. In **Route**, that means one field for each provider under **Providers**.

## Operations

| Resource | Operation | What it does |
|---|---|---|
| Text | **Generate** | One provider and model. Retries transient errors. No fallback. |
| Text | **Route** | Several candidates, chosen by a routing strategy, with retries and automatic fallback. |
| Model | **Get Many** | Lists the models your key can use with a provider; for Gemini, only models that support `generateContent`. |
| Provider | **Check Health** | Checks one or more providers and reports a status for each. |

Generate and Route share these parameters:

- **System Prompt** (optional) and **Prompt** (required).
- **Options**:
  - Response Format: Text, JSON Object or JSON Schema, with JSON Schema, JSON Schema Name and Strict Schema.
  - Maximum Output Tokens, Temperature, Top P.
  - Timeout (Ms), default 60 000.
  - Unsupported Parameters.
  - Model Pricing.
  - Include Raw Response.
- **Retry and Fallback**: see [below](#retries-fallback-and-timeouts).

### Unsupported parameters

A provider may not accept a parameter you set: Anthropic rejects Temperature and Top P, and DeepSeek has no JSON Schema mode. **Unsupported Parameters** decides what happens:

- **Drop and Warn** (default): the parameter is left out and named in `warnings`. An unsupported JSON Schema format is downgraded to JSON Object where the provider has it, otherwise to Text.
- **Stop With an Error**: the item fails before any provider is called.

The node never sends a parameter it knows the provider will reject.

### Structured output

With **JSON Object** or **JSON Schema**, the node parses the reply into `response.structuredOutput`. One surrounding code fence is stripped first.

The response fails as `malformed_response` in three cases: it is not valid JSON, it is empty, or it was cut off at the token limit. In Route, you can make that error fall back to another candidate.

The node does **not** validate the parsed JSON against your schema. Enforcing the schema is the provider's job.

## Routing

The routing engine contains no provider-specific code. It works on a list of **candidates**, each a provider, a model ID and a priority, and builds an ordered plan from them:

| Strategy | Order |
|---|---|
| **Priority** | Lowest priority number first. Ties keep the order of the list. |
| **Round Robin** | Priority order, rotated by one position for each item, so load spreads across candidates. The position is kept in the workflow's static data, which n8n saves only for **production** executions. Manual test runs always start at the same position. |
| **Single Provider** | Only the candidates of **Target Provider**, in priority order. |
| **Lowest Estimated Cost** | Cheapest **worst-case** cost first: estimated prompt tokens plus **Maximum Output Tokens**, at your **Model Pricing** prices. Candidates without a price go last, with a warning. Fails if none has a price. Requires Maximum Output Tokens. |
| **Manual** | The candidate named in **Route To** goes first: `anthropic`, or `anthropic:model-id`. Usually set with an expression. The other candidates stay as fallbacks. |

**Routing Constraints** can remove candidates before the plan is built:

- **Max Estimated Cost**: skips candidates whose worst-case cost is higher. Candidates without a price are skipped too, because their cost is unknown.
- **Max Latency (Ms)**: skips candidates whose **measured** average latency is higher. The average is an exponentially weighted moving average of successful calls from earlier production executions of this node. Candidates not yet measured are kept.

Every skipped candidate is listed in `routing.skippedCandidates` with the reason. If nothing is left, the item fails with a `routing` error.

Cost routing finds the cheapest option under **your** prices and a **worst-case** token estimate. It does not fetch live prices, and it does not guarantee that the cheapest candidate produced the cheapest actual bill.

## Retries, fallback and timeouts

```text
              ┌──────────────────────┐
 item ──────▶ │ plan: order and      │
              │ filter candidates    │
              └──────────┬───────────┘
                         ▼
              ┌──────────────────────┐   transient error and retries left
              │ call candidate N     │◀──────────────┐
              └──────────┬───────────┘               │
                         │                ┌──────────┴─────────┐
                success  │  error ──────▶ │ wait with backoff  │
                         ▼                └────────────────────┘
                   output item            │ retries used up, or a non-retryable error
                                          ▼
                               error in "Fall Back On"?  ── no ──▶ fail the item
                                          │ yes
                                          ▼
                               next candidate (N + 1), if any are left
                               and Max Total Attempts is not reached
```

**Retries** apply to the same candidate and only to transient errors: rate limits, 5xx and overload errors, and network failures.

- The wait doubles after each retry, from **Initial Backoff** (1 s by default) up to **Max Backoff** (30 s by default; 300 s at most). **Jitter** randomizes each wait to between 50% and 100% of it.
- A provider's `Retry-After` header is respected. If it asks for a wait longer than Max Backoff, the gateway stops retrying that candidate.
- **Max Retries per Candidate** is 2 by default and 10 at most.

**Permanent errors are never retried**:

- invalid or expired keys, and permission errors
- invalid requests, unknown models, unsupported parameters
- context length exceeded
- exhausted quota or credit

**Fallback** (Route only) moves on to the next candidate after an error listed in **Fall Back On**. The default list is rate limited, provider unavailable, network failure, and quota or credit exhausted. You can add:

- authentication failed
- permission denied
- model not available
- unsupported parameter
- context length exceeded
- invalid JSON output

An **invalid request** never falls back, because the next provider would receive the same broken request.

**No infinite loops.**

- Every candidate is tried at most once.
- Each candidate is retried at most Max Retries times.
- **Max Total Attempts** caps all provider calls for one item, at 10 by default and 50 at most, whatever the other settings say.

**Timeouts are ambiguous.** A call that timed out on your side may still have completed, and been billed, on the provider's side. **On Timeout** sets the policy:

| On Timeout | Generate | Route |
|---|---|---|
| Stop | default | available |
| Try Next Candidate | not available | **default**: does not repeat the call on the same provider |
| Retry (then try next candidate) | available | available. May bill each timed-out call. |

Every call is recorded in `routing.attemptLog`, whether it succeeded or failed, with provider, model, attempt number, outcome, error code, HTTP status, latency, backoff and the provider's request ID.

## Usage and cost tracking

`usage` reports what the provider returned:

- `inputTokens`
- `outputTokens`, including reasoning or thought tokens where the provider counts them
- `totalTokens`
- `cachedInputTokens`
- `reasoningTokens`

A field is `null` when the provider does not report it. The node **never** estimates the tokens of a response.

`estimatedCost` is computed only from the prices you enter under **Options → Model Pricing**: input, output and optional cached-input price per million tokens, for one model or `*` for every model of a provider. **The package ships no prices.** Provider prices change, so copy current ones from each provider's pricing page. `usage.basis` says how the figure was produced:

| `basis` | Meaning |
|---|---|
| `configured_pricing` | Computed from your prices and the reported tokens. |
| `no_pricing_configured` | No price matched this provider and model. `estimatedCost` is `null`. |
| `usage_not_reported` | The provider reported no token counts. `estimatedCost` is `null`. |

Cached input tokens use the cached price when you set one, and the input price otherwise. **Currency** is only a label: no conversion is done.

## Output format

Generate and Route emit one item per input item. Here is a Route run where Anthropic was overloaded twice and OpenAI answered. It was produced by the test harness with mocked HTTP.

```json
{
  "success": true,
  "provider": "openai",
  "model": "gpt-model-id",
  "reportedModel": "gpt-test-2026",
  "response": {
    "text": "Paris is the capital of France.",
    "structuredOutput": null,
    "refusal": null,
    "finishReason": "stop",
    "rawFinishReason": "stop"
  },
  "usage": {
    "inputTokens": 12,
    "outputTokens": 30,
    "totalTokens": 42,
    "cachedInputTokens": 4,
    "reasoningTokens": 10,
    "estimatedCost": 0.0000198,
    "currency": "USD",
    "basis": "configured_pricing"
  },
  "routing": {
    "strategy": "priority",
    "attempts": 3,
    "retries": 1,
    "fallbackUsed": true,
    "originalProvider": "anthropic",
    "originalModel": "claude-model-id",
    "finalProvider": "openai",
    "finalModel": "gpt-model-id",
    "attemptLog": [
      { "provider": "anthropic", "model": "claude-model-id", "attempt": 1, "outcome": "error",
        "errorCode": "provider_unavailable", "errorMessage": "anthropic returned HTTP 529: Overloaded",
        "httpStatus": 529, "latencyMs": 400, "backoffMs": 1000, "requestId": null },
      { "provider": "anthropic", "model": "claude-model-id", "attempt": 2, "outcome": "error",
        "errorCode": "provider_unavailable", "errorMessage": "anthropic returned HTTP 529: Overloaded",
        "httpStatus": 529, "latencyMs": 400, "backoffMs": null, "requestId": null },
      { "provider": "openai", "model": "gpt-model-id", "attempt": 1, "outcome": "success",
        "errorCode": null, "errorMessage": null, "httpStatus": null, "latencyMs": 400,
        "backoffMs": null, "requestId": null }
    ],
    "skippedCandidates": []
  },
  "performance": { "latencyMs": 400, "totalDurationMs": 3800 },
  "warnings": [],
  "requestId": null
}
```

- `finishReason` is one of `stop`, `length`, `content_filter`, `tool_calls` or `other`. `rawFinishReason` keeps the provider's own value.
- `refusal` holds the provider's refusal text when it declined, for example a blocked Gemini prompt or an Anthropic `refusal` stop reason. A refusal is a **successful** call with `finishReason: "content_filter"`. It is not an error and does not trigger fallback.
- `performance.latencyMs` is the successful call. `totalDurationMs` includes failed attempts and backoff waits.
- `rawResponse` is added only when **Include Raw Response** is on.

**Model → Get Many** emits one item per model: `{ provider, id, displayName, inputTokenLimit, outputTokenLimit }`. Limits are `null` where the provider does not list them.

**Provider → Check Health** emits one item per provider: `{ provider, status, healthy, latencyMs, httpStatus, modelCount, errorCode, message, checkedWith, checkedAt }`. `status` is one of:

| `status` | Meaning |
|---|---|
| `healthy` | The provider answered the check. |
| `auth_failed` | The key was rejected or lacks permission. |
| `rate_limited` | The provider rate-limited the check. |
| `quota_exceeded` | Quota or credit is exhausted. |
| `unavailable` | The provider returned a server error or reported itself overloaded. |
| `unreachable` | The check timed out or hit a network failure. |
| `not_configured` | No usable credential is selected. |
| `error` | Anything else. |

The check lists models (`checkedWith: "model_list"`), so it costs no tokens. It proves the API is reachable and the key is accepted. It does **not** prove that the account has generation quota left or that a particular model is serving. The node reports what it measured and never a status it did not observe.

## Error handling

Provider errors are normalized into one set of codes:

| Code | Typical cause | Retried | Falls back by default |
|---|---|---|---|
| `rate_limit` | HTTP 429 | yes | yes |
| `provider_unavailable` | 5xx, 529 overloaded, Groq 498 | yes | yes |
| `network` | connection refused or reset, DNS failure | yes | yes |
| `timeout` | no answer within Timeout, HTTP 408 or 504 | per On Timeout | per On Timeout |
| `quota_exceeded` | 402, `insufficient_quota`, exhausted credit | no | yes |
| `authentication` | 401, invalid key | no | opt-in |
| `permission_denied` | 403 | no | opt-in |
| `unsupported_model` | 404, model not found | no | opt-in |
| `unsupported_parameter` | provider rejects a parameter | no | opt-in |
| `context_length` | prompt too long | no | opt-in |
| `malformed_response` | unexpected response shape, invalid JSON output | no | opt-in |
| `invalid_request` | any other 4xx | no | never |
| `missing_credentials` | no credential selected for a provider | no | never |
| `routing` | invalid routing configuration, no candidate left | no | never |

What happens to a failed item depends on **Continue On Fail**:

- **Off**: the node throws. Provider errors become a `NodeApiError` with the HTTP code, a hint and a summary of every attempt. Configuration errors become a `NodeOperationError`.
- **On**: the node emits the item below and goes on with the next item.

```json
{
  "success": false,
  "error": { "code": "rate_limit", "message": "…", "provider": "openai", "model": "…",
             "httpStatus": 429, "retryAfterMs": 2000, "requestId": "…" },
  "routing": { "attempts": 3, "attemptLog": [ … ] }
}
```

## Examples

**Cheap first, strong as backup.**

1. Choose Route with Priority, with candidate 1 a small Groq model and candidate 2 an OpenAI model.
2. Keep the default **Fall Back On**.
3. Rate limits and outages on Groq now move to OpenAI, while bad requests fail straight away.

**Classify into JSON.**

1. Choose Generate with OpenAI.
2. Set **Response Format** to JSON Schema, with schema `{"type":"object","properties":{"label":{"type":"string","enum":["spam","ham"]}},"required":["label"],"additionalProperties":false}`.
3. Read the result from `{{ $json.response.structuredOutput.label }}`.

**Spend cap.**

1. Choose Route with Lowest Estimated Cost.
2. Set **Maximum Output Tokens** to 500 and add **Model Pricing** rows for each candidate.
3. Set **Max Estimated Cost** to `0.002`. Candidates whose worst case is higher are skipped, and the result says which.

**Per-item routing.**

1. Choose Route with Manual.
2. Set **Route To** to `{{ $json.tier === 'premium' ? 'anthropic' : 'groq' }}`.

**Monitor providers.**

1. Add a Schedule Trigger, then **Provider → Check Health** with every provider selected.
2. Add an IF node on `{{ $json.healthy }}` and alert on false.

## Security

- API keys live only in n8n credentials and are sent by n8n's own authentication (`httpRequestWithAuthentication`). The node never reads keys from parameters or environment variables.
- Keys are never written to output items, error messages or error descriptions.
  - Error items, error messages, health results and routing metadata, including the attempt log, pass through a redactor. It removes your configured keys, plus anything shaped like a provider key (`sk-…`, `sk-ant-…`, `gsk_…`, `AIza…`) or a `Bearer` token.
  - The model's own reply (`response`) is passed through unchanged.
  - Error bodies are built from the normalized error, never from the raw HTTP error, which can carry request headers.
- The node has no logging of its own, no runtime dependencies, and no file-system or environment access.

## Limitations

- **Not tested against live APIs.** All 105 tests use mocked HTTP. The request and response shapes follow each provider's current API reference, but a real call with your own key is still needed. See [docs/PUBLISHING.md](docs/PUBLISHING.md).
- **Text in, text out.** There are no images, audio, files, tool or function calling, streaming, multi-turn conversations, embeddings, or provider-specific features such as thinking budgets or prompt caching controls.
- **Token estimates for routing are rough.** Cost routing and the cost cap estimate prompt tokens at about four characters per token. Reported `usage` always comes from the provider.
- **Latency data and the round-robin position** persist only between **production** executions, through n8n workflow static data. They are per node and per workflow, and are lost if the workflow's static data is reset.
- **Groq JSON Schema** works only on the Groq models that support it. On other models Groq returns an error, which is classified as `invalid_request` or `unsupported_parameter`.
- **A health check** shows reachability and key validity, not quota or the state of a particular model.
- **Not eligible for n8n verification** (one third-party service per package); see [docs/VERIFICATION_CHECKLIST.md](docs/VERIFICATION_CHECKLIST.md).

## Development

You need a current Node.js LTS release and npm. CI uses `lts/*`.

```bash
npm install
npm run dev         # n8n with this node loaded, at http://localhost:5678
npm run lint        # n8n community-node lint rules
npm run typecheck   # strict TypeScript over source and tests
npm test            # Vitest, mocked HTTP only, no network
npm run build       # compile to dist/
```

The layout and how to add a provider are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Contribution rules are in [CONTRIBUTING.md](CONTRIBUTING.md). Releasing is covered in [docs/PUBLISHING.md](docs/PUBLISHING.md).

### Tests

The suite covers the 16 required scenarios, each named in its test title:

1–5. Successful OpenAI, Anthropic, Gemini, Groq and DeepSeek requests.
6. Invalid API key.
7. Rate limit.
8. Timeout.
9. Fallback to a second provider.
10. All providers failing.
11. Invalid routing configuration.
12. Missing credentials.
13. Token usage normalization.
14. Cost estimation.
15. Malformed provider response.
16. Unsupported parameters.

It also has tests for the error classifier, the redactor, retry and backoff math, every routing strategy, and the n8n node's `execute()` run against a fake n8n context.

## Roadmap

These items are not implemented:

- Multi-turn conversations (a messages array input).
- Tool and function calling with a normalized tool-call output.
- Streaming, if n8n exposes a suitable API for community nodes.
- Image input for the providers that accept it.
- Optional schema validation of structured output.
- Further OpenAI-compatible providers (for example Mistral or Together), each added only after its adapter is implemented and tested.
- A live smoke-test script, run by hand with real keys and kept out of CI.

## License

[MIT](LICENSE.md)
