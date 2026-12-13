# Contributing

Thanks for helping. This guide covers the essentials. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the code fits together.

## Setup

```bash
git clone https://github.com/Abinithishkumarprabakaran/n8n-nodes-ai-gateway.git
cd n8n-nodes-ai-gateway
npm install
npm run dev   # starts n8n with this node loaded
```

## Before you open a pull request

Every check below must pass. CI runs the same ones.

```bash
npm run lint        # n8n community-node rules
npm run typecheck   # strict TypeScript, source and tests
npm test            # Vitest
npm run build
```

## Rules

- **No runtime dependencies.** Use what `n8n-workflow` provides. Dev dependencies are fine.
- **No access to `process`, environment variables, the file system, or timers** (`setTimeout` and similar). Use `sleep` from `n8n-workflow` for waits. The linter enforces this.
- **All HTTP goes through the injected `HttpClient`.** In the node, that is `httpRequestWithAuthentication`. Never build an auth header yourself.
- **Keep `core/` free of n8n imports**, so it stays testable with scripted HTTP and a fake clock.
- **Tests never call real APIs.** Use `scriptedHttp()` from `test/helpers/mockHttp.ts`. Build fake keys with `fakeKey()` instead of writing key-shaped literals. That keeps the secret scanners quiet and makes it obvious no real key is involved.
- **Never fabricate data.**
  - Token counts come from the provider or are `null`.
  - Prices come from the user.
  - Health reflects what was measured.
  - Do not claim a capability in `capabilities` or in the docs that the adapter does not implement and test.
- **Classify errors, don't string-match them in policy code.** Retry and fallback decide on the `AIErrorCode` alone.
- **Every new output field or error path needs a test.** That includes checking that no configured key appears in the output.
- **User-facing text:**
  - Sentence case for descriptions, Title Case for display names, no trailing period on a single-sentence description.
  - Follow n8n's UX guidelines and the linter's hints.

## Adding a provider

Follow the checklist in [docs/ARCHITECTURE.md → Adding a provider](docs/ARCHITECTURE.md#adding-a-provider). Your pull request should cite the official API reference pages you used for:

- the request and response shape
- the usage fields
- the error envelope and status codes
- the model-list endpoint

## Commits and changelog

- Write commit messages that say what changed and why.
- Add a line under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md) for any user-visible change.

## Reporting bugs

Open an issue with:

- the n8n version and the version of this package;
- the operation and settings involved;
- the output or error, **with keys removed**. The node redacts keys it knows about, but check anyway.

## Code of conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md).
