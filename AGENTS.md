# Roam Tools

This is a public collection of native Pi Roam plugins and skills. See `README.md` for setup and `plugins/brave-search/` for a working example.

## Working in this repository

- Treat the sibling `../pi-tools/` checkout as read-only. Never import from it at runtime or share credentials, configuration or skill state with Pi CLI.
- Use Roam's built-in subagents, settings, permissions and secrets.
- Prefer the smallest complete change. Keep plugins independently configurable and avoid cross-plugin dependencies. Extract shared code only when there is a second concrete use.
- Keep secrets, private workspace data, browser profiles, and machine-specific paths out of this public repository. Use synthetic or sanitized test fixtures.

## Before implementing a plugin

Use `pi__docs__tools__read` in Code Mode to check the installed version's docs. Start with `pi:pi-roam`, `pi:writing-plugins`, and `pi:plugins`. Consult `pi:recipes`, `pi:names`, `pi:testing`, and the relevant built-in plugin docs as needed. Use public APIs rather than importing built-in implementation files.

Plugins live in `plugins/<slug>/` and share the root package and lockfile. Each plugin owns its manifest, code, tests, and README. Use a non-reserved plugin namespace (`pi.` and `earendil.` are reserved). Do not assume a CLI tool name will be its Code Mode name.

## Implementation and review

- Keep business logic separate from Roam registration, storage, and UI. Return structured, bounded results with explicit errors and truncation indicators so Code Mode can filter before sending text to the model.
- Enforce access in server code, not just by hiding UI controls. Use Roam's secrets infrastructure for credentials. Never put secrets in tool arguments, results, logs, or test snapshots.
- Prefer native UI extension points to replacing built-in components. Document setup, permissions, privacy implications, and example usage in each plugin's README.
- Run browsers headlessly by default, including tests and saved profiles. Require explicit human approval in Roam for every visible launch. Never fall back to a visible window. Warn about unsaved state before switching modes, restart the browser and never replay actions automatically.
- Keep routine tests offline and deterministic. Make live tests opt-in. Follow the current Roam starter's TypeScript, Biome, plugin validation, and test conventions. Run `npm run check` and `npm test`, plus `npm run test:page` for UI changes. Report any checks not run.
- Distinguish development from deployment. Confirm before installing or applying plugins to a running Pi, restarting it, or publishing changes.
