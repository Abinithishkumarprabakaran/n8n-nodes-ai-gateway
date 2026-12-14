# Changelog

All notable changes to this package are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.1] - 2026-12-14

### Changed

- Published as `n8n-nodes-llm-router`, the package name from now on. No code changes.
- The TypeScript build cache (`dist/tsconfig.tsbuildinfo`) is no longer included in the package.

## [0.1.0] - 2026-12-14

First release, published only as `@nithishkumarak/n8n-nodes-llm-gateway`, which is retired.

### Added

- **AI Gateway** node with three resources:
  - **Text → Generate**: one provider and one model.
  - **Text → Route**: routing across several candidates, with automatic fallback.
  - **Model → Get Many** and **Provider → Check Health**.
- Provider adapters, each covered by mocked tests:
  - OpenAI: Chat Completions.
  - Anthropic: Messages, API version `2026-10-21`.
  - Google Gemini: `generateContent`.
  - Groq and DeepSeek: OpenAI-compatible APIs.
- One credential type per provider, each with a credential test that lists models and spends no tokens.
- Routing strategies: priority, round robin, single provider, lowest estimated cost and manual.
- Routing constraints: maximum estimated cost and maximum measured latency.
- Retries with exponential backoff, jitter and `Retry-After` support. Permanent errors are never retried.
- Configurable fallback triggers, a hard cap on total attempts, and an explicit policy for ambiguous timeouts.
- A standard response format: text, parsed structured output, refusal, finish reason, normalized token usage, cost estimate, attempt log and latency.
- Cost estimates computed only from user-configured prices. The package ships no prices.
- Normalized error codes. Provider failures surface as `NodeApiError` and configuration failures as `NodeOperationError`. Continue On Fail is supported.
- Redaction of API keys and key-shaped strings from every output and error.
