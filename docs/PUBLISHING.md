# Publishing to npm

Since **1 May 2026**, n8n requires every community node to be published from a GitHub Actions workflow with an npm **provenance** statement. `.github/workflows/publish.yml` does that. It runs the type-check and the tests, then `npm run release` with provenance, whenever a version tag is pushed.

**Do not publish from your own machine with `npm publish`.**

## One-time setup

1. **The GitHub repository.** `package.json` points at `https://github.com/Abinithishkumarprabakaran/n8n-nodes-ai-gateway`, which exists and is public. If you move it, update `homepage`, `repository` and `bugs` in `package.json`, the URLs in `nodes/AiGateway/AiGateway.node.json`, and the `documentationUrl` of every credential in `credentials/`.
2. **Add the remote and push** the default branch. CI (`.github/workflows/ci.yml`) runs lint, type-check, tests and build on every push and pull request.

   ```bash
   git remote add origin https://github.com/Abinithishkumarprabakaran/n8n-nodes-ai-gateway.git
   git push -u origin main
   ```
3. **Check the npm name.** It is `@nithishkumarak/n8n-nodes-llm-gateway`, scoped to the npm user `nithishkumarak`. `n8n-nodes-ai-gateway` is taken, and npm rejected `n8n-nodes-llm-gateway` with `E403 … Package name too similar to existing package n8n-nodes-llmgateway`: npm compares unscoped names with punctuation removed. A scoped name avoids that check. Check it again just before the first publish:

   ```bash
   npm view @nithishkumarak/n8n-nodes-llm-gateway   # "404 Not Found" means the name is still free
   ```

4. **Set up authentication.** Choose one of these:
   - **Trusted Publishing (recommended, no long-lived secret).** On npmjs.com, open the package settings → *Trusted Publishers* → *GitHub Actions*. Enter your GitHub owner, the repository name and the workflow `publish.yml`.
     - A package that does not exist yet has no settings page. Two ways around that: do the first publish with option B, then switch to this. Or check npm's current documentation for configuring a trusted publisher before the first publish.
   - **Automation token.** Create a granular access token on npmjs.com with read and write access to this package. Add it to the GitHub repository as the Actions secret `NPM_TOKEN`. Actions secrets belong to one repository, so a token already set up for another package's repository does not carry over: this repository needs its own.
5. **Leave `publishConfig` in `package.json`.** It sets `"access": "public"` and `"provenance": true`. Without it, the first publish from GitHub Actions fails with `npm error code EUSAGE: Can't generate provenance for new or private package, you must set access to public`.

## Before each release

Run the full check locally:

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npm pack --dry-run   # the tarball should contain only dist/, package.json, README.md and LICENSE.md
```

Then do a **manual test with real keys**. The automated tests mock all HTTP, so this is the only check of the live APIs:

1. `npm run dev` starts n8n with the node loaded, at `http://localhost:5678`.
2. Create a credential for each provider and press **Test** on each.
3. For each provider, run:
   - **Text → Generate**: once with Text and once with JSON Schema where the provider supports it.
   - **Model → Get Many**.
   - **Provider → Check Health**.
4. Run **Text → Route** with a deliberately broken first candidate, such as a non-existent model with **Model Not Available** added to **Fall Back On**. Confirm that the fallback succeeds and that the attempt log is correct.
5. Check that no output or error shows an API key.

Finally, update `CHANGELOG.md`.

## Releasing

```bash
npm run release
```

`n8n-node release` uses release-it. It runs lint and build, asks for the version bump, commits, tags and pushes. The pushed tag (for example `0.1.0`) starts `publish.yml`, which publishes to npm with provenance.

**The first version may be staged.** npm can put a new package into staged publishing. A `0.0.0-stage` placeholder goes live, and the real version only becomes `latest` after you approve it on npmjs.com. If `npm view @nithishkumarak/n8n-nodes-llm-gateway` shows only the placeholder after the workflow succeeds, look for the pending approval in the package's page on npmjs.com.

After it publishes, check two things:

- that the package page on npmjs.com shows the provenance badge;
- the result of n8n's scanner:

  ```powershell
  npx @n8n/scan-community-package @nithishkumarak/n8n-nodes-llm-gateway
  ```

  On Windows, run the scanner from **PowerShell**, not Git Bash. Git Bash's GNU `tar` reads a `C:\…` path as a remote host and the scan fails; PowerShell uses Windows' own `tar`.

## Getting the node in front of users

Self-hosted n8n users install it by name: **Settings → Community Nodes → Install → `@nithishkumarak/n8n-nodes-llm-gateway`**.

The package **cannot currently be verified** for n8n Cloud, because it integrates several third-party services. [VERIFICATION_CHECKLIST.md](VERIFICATION_CHECKLIST.md) has the details. Submitting it through the n8n Creator Portal is therefore not expected to succeed unless the package is split.
