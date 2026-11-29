# Dicebound maintenance

- This folder is the root of the SillyTavern extension and its Git repository. Keep `manifest.json` at the repository root.
- Remote repository: `https://github.com/astrakonnor/dicebound`; release branch: `main`.
- The owner has requested that future fixes and features requested in this conversation be committed and pushed to this repository after appropriate checks. Report the published commit and testing status. If authentication or checks fail, report the blocker rather than claiming publication succeeded.
- Before editing, inspect Git status and preserve unrelated user changes. Stage only files belonging to the requested work. Never force-push or overwrite remote changes.
- Keep the Russian UI and documentation consistent. Use `SillyTavern.getContext()` for integration; avoid unnecessary dependencies or build steps.
- Run `npm test` (Node.js 20+) for rule changes. The same suite is available in the demo browser with `(await import('./tests/rules.js')).runRulesTests()`. Verify relevant UI flows for interface changes. GitHub Actions checks every push to `main`.
- For published behavior changes, keep `manifest.json` and `package.json` versions in sync and update the README as needed.
- `auto_update` opts into SillyTavern's update mechanism, not a continuously running background updater. Explain manual update steps when providing a new version for testing.
- The demo mocks SillyTavern. Distinguish browser-demo validation from validation in a live SillyTavern installation with an LLM.
