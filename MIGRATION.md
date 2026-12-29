# From Pi CLI to Pi Roam

Roam is the daily driver. Keep [pi-tools](https://github.com/kensonjohnson/pi-tools) available as a CLI fallback, but design new features for Roam. The goal is to preserve useful workflows, not reproduce every command or terminal widget.

Paths beginning with `../pi-tools/` refer to the sibling checkout, not dependencies of this project.

## 1. Brave Search — complete

The collection uses Roam's multi-plugin layout. [Brave Search](plugins/brave-search/README.md) replaces the CLI's `brave_search` and `web_content` tools with `kenson__brave__connection__search` and `kenson__brave__connection__read`. Optional `fetch_content` enriches up to three hits. Article reading works without a key.

The [local checks](README.md#develop) cover permissions, encrypted credential handling, search parameters, failure handling, public URL restrictions, limits and extraction. Live verification confirmed that an unconfigured session was denied, then successfully searched and read a selected article after setup.

## 2. Session Stats — complete

[Session Stats](plugins/session-stats/README.md) adds output tokens per second to the native composer footer. Roam still owns context usage, cache hit rate, and cost. Completed responses expose `usage.output` and `durationMs`: model request time includes initial latency but excludes tool execution.

Unlike `../pi-tools/extensions/custom-stats-footer/metrics.ts`, the weighted average uses up to 10 recent timed responses from the active conversation's live window. No history fetches or persisted counters. The two-row footer was verified live: model, thinking level and computer above speed, quota and native figures. The terminal spinner is out of scope. Codex quota tracking is a separate plugin so Session Stats needs no provider access.

## 3. Browser Tools — Phase 1 complete

Reference: `../pi-tools/extensions/browser-tools/`, especially `limits.md`, `sessions.ts`, `profiles.ts`, and the lifecycle and privacy tests.

Run Chromium headless by default, including tests and sessions using saved profiles. The plugin must require explicit human approval through Roam before each visible launch, including login, MFA, or debugging. Never fall back to a visible window automatically. Switching modes requires a restart; warn about unsaved state before approval and never replay actions automatically.

[Browser Tools](plugins/browser-tools/README.md) supports session-owned Playwright browsers, private profile leases, tabs, navigation, snapshots and actions, viewport screenshots, rendered text and basic dialogs. Manual handoff suspends automation and capture. Live verification covered all seven tools, human approval through the session pane, and a successful return to headless operation with fresh IDs.

## 4. Codex Quota — complete

[Codex Quota](plugins/codex-quota/README.md) restores the weekly percentage remaining, pace color, reset countdown and five-minute refresh from `../pi-tools/extensions/custom-stats-footer.ts`. The live footer showed the remaining percentage and reset countdown using Roam’s existing OpenAI Codex subscription sign-in, independent of the active model. The ChatGPT usage endpoint is undocumented; show an unavailable indicator rather than guessing when the weekly limit is absent.

## 5. Browser Tools — Phase 2

Verified opt-in console and network diagnostics live, including incremental reads and redaction. [Downloads and temporary artifacts](plugins/browser-tools/README.md#downloads-and-temporary-artifacts) are implemented and tested in isolated Roam: bounded reads, cancellation and explicit no-overwrite saves to session uploads. Consider live browser preview only if needed.

## 6. Slack — public channels

Reference: `../pi-tools/extensions/slack/`, especially `oauth.ts`, `workspaces.ts`, `search.ts`, `conversations.ts`, and `files.ts`.

[Slack Reader](plugins/slack/README.md) supports read-only public-channel search, history and threads. Each workspace uses a separately selected Roam connection with native OAuth and vault storage. Isolated tests cover callback state, token refresh, inherited access and workspace isolation; live Slack verification is pending. Do not import the CLI's plaintext credential file. Private-channel and DM access require separate consideration. Keep future file downloads explicit and never overwrite existing files.

## What not to port yet

- **Subagents and settings:** use Roam's built-ins. Retain useful task and research instructions, report formats, and delegation practices in skills rather than a second worker runtime.
- **Skills:** review `../pi-tools/skills/` as each workflow returns. Update tool names and replace dependencies on `../../lib/paths.ts` before relocating planning or research skills. Check `pi.prompt` for discovery paths; a repository-level `skills/` directory alone does not enable them.
- **Project memory:** reconsider if transcript search and project instructions leave gaps in curated decisions and practices.
- **Tool output compression:** measure actual context costs after using Code Mode filtering before adding persistence and retrieval machinery.
- **Prompt ratings:** a future idea, not an existing feature to migrate. See `../pi-tools/extensions/prompt-ratings/README.md`.
