# n8n community-node verification checklist

Sources:

- n8n's [verification guidelines](https://docs.n8n.io/integrations/creating-nodes/build/reference/verification-guidelines/)
- n8n's [submission guide](https://docs.n8n.io/integrations/creating-nodes/deploy/submit-community-nodes/)
- the rules of `@n8n/eslint-plugin-community-nodes`, which `npm run lint` applies

Status as of version 0.1.1, published to npm as `n8n-nodes-llm-router` on 14 December 2026.

## Summary

The package meets the **technical** rules for verified community nodes. It is **not eligible for verification**, because the guidelines say:

> "Each package should integrate one third-party service."

The guidelines add that packages acting as a proxy layer for several services generally don't qualify. This node integrates five AI providers by design. The submission guide also says n8n may reject nodes that compete with its paid features. n8n has its own multi-provider AI nodes, so that is a further risk.

It can still be **published to npm and installed as an unverified community node** on self-hosted n8n. Verification would require splitting the package into one package per provider. That would remove the cross-provider routing and fallback, which are the reason the package exists.

## Checklist

| Requirement | Status | Evidence |
|---|---|---|
| Package name `n8n-nodes-…` or `@scope/n8n-nodes-…` | ✅ | `n8n-nodes-llm-router` |
| `n8n-community-node-package` keyword | ✅ | `package.json` → `keywords` |
| MIT license | ✅ | `LICENSE.md`, `package.json` → `license` |
| No runtime dependencies | ✅ | `package.json` has only `devDependencies` and the `n8n-workflow` peer dependency |
| No environment-variable or file-system access | ✅ | Enforced by lint (`no-restricted-globals`, `no-restricted-imports`) |
| No restricted globals (`setTimeout`, `process` …) | ✅ | Waits use `sleep` from `n8n-workflow` |
| Lint passes (`npm run lint`) | ✅ | 0 problems |
| Built with the n8n-node CLI scaffold | ✅ | `@n8n/node-cli` 1.5.5, from the official starter |
| HTTP through n8n helpers, credentials not handled by hand | ✅ | `httpRequestWithAuthentication` only |
| Credentials have a test request | ✅ | Each credential lists models; this spends no tokens |
| API keys are password fields | ✅ | `typeOptions: { password: true }` |
| Errors use `NodeApiError` / `NodeOperationError` | ✅ | `operations/errors.ts`; lint rule `require-node-api-error` passes |
| Continue On Fail supported, `pairedItem` set | ✅ | `AiGateway.node.ts` |
| Light and dark SVG icons | ✅ | `icons/`, `nodes/AiGateway/` |
| Codex file with community categories | ✅ | `AiGateway.node.json` → `Development` |
| English UI text, n8n UX conventions | ✅ | Linted; display names in Title Case |
| README in the package | ✅ | `README.md` |
| Published via GitHub Actions with provenance | ✅ | 0.1.1 published by `.github/workflows/publish.yml` from commit `2cc04e2`; the npm package page shows the provenance badge. See [PUBLISHING.md](PUBLISHING.md) |
| `npx @n8n/scan-community-package n8n-nodes-llm-router` passes | ✅ | 0.1.1: provenance check passed, source traced to `2cc04e2`, "passed all security checks" |
| **One third-party service per package** | ❌ **Fails** | Five providers by design |
| Does not compete with n8n paid features | ⚠️ Uncertain | n8n ships its own AI and model nodes |
| Tested in a running n8n instance | ⏳ Not done | See the manual test plan in [PUBLISHING.md](PUBLISHING.md). What has run so far: the automated tests, lint, the build, and a load check. The load check loaded the built `dist/` node and resolved its parameters, credential display rules and per-operation options with `n8n-workflow`'s `NodeHelpers`. |
