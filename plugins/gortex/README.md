# Gortex

Use [Gortex](https://github.com/zzet/gortex) to find symbols, callers and code before reading whole files. Roam runs the graph tools through its built-in MCP support. This plugin adds the repository briefing and read guidance from Gortex's [Pi hook protocol](https://github.com/gortexhq/pi). It doesn't load the CLI extension or read its settings.

## Open the dashboard

[Enable the collection](../../README.md#install-locally) and **Gortex** (`kenson.gortex`). As a Pi owner, choose **+ beside Chat → Gortex**. The pane works without MCP or a guidance setting. It needs `gortex` on the Pi server’s PATH. The dashboard was tested with CLI 0.64.15. Older versions may not provide every report.

- **Overview** shows the current local folder, installed and running versions, readiness, uptime, resident memory and MCP connection count. For a remote conversation the pane still reports **This device**, without matching the remote folder to a local path.
- **Repositories** lists registered roots, file and graph counts, last index times and lifetime token savings where available. Freshness compares the base index with Git HEAD, not uncommitted changes or each linked worktree. The current folder matches the most specific registered parent path.
- **Usage** shows calls counted, tokens returned and estimated tokens saved for today, the last seven days or all time. The numbers come from `gortex savings --json --verbose` across clients on this machine. They are not Roam-only usage or billing credits.

**Refresh** reads the [public CLI reports](https://github.com/zzet/gortex/blob/main/docs/cli.md). The pane also refreshes on opening and once a minute while visible. Each report has an eight-second timeout and a 2 MiB output limit. A missing or invalid report doesn't hide the others. The plugin doesn't read SQLite or transcripts, save usage history or send dashboard data to agents. Repository paths are visible to Pi owners. The server denies dashboard access to other people and agents.

To **Track** an unregistered repository, open a session at its local Git root. Expand a tracked row to **Reindex** the full repository or **Untrack** it. Each action asks for confirmation with the absolute path before running. Changes affect other Gortex clients, not just this session. Untracking can remove indexes and dependent views, not source files. If a command times out after 60 seconds, check the daemon before retrying. These controls are separate from permissions for the MCP tools and shell.

## Connect the tools

1. On the machine where the agent works, check `gortex version` and `gortex repos`. Use Gortex 0.61.2 or newer with the Pi hook bridge. Choose a repository you already index.
2. Merge the following entry into `~/.config/pi/mcp.json` on that machine. This enables the server wherever Roam permits that machine file. For one trusted project instead, put it in `.pi/mcp.json` in the working folder and enable the project file in that project's **Settings → mcp.json**. Review the entire file first: it can start programs.

```json
{
  "mcpServers": {
    "gortex": { "command": "gortex", "args": ["mcp"], "timeout": 600 }
  }
}
```

Keep the name `gortex` and omit `cwd`. Roam starts the program at the conversation's working location and routes calls there. A single fixed-folder server in Global won't follow projects. Don't register a second server with the same name. `gortex mcp` can start the shared Gortex daemon.

For a tool preset, use the arguments your `gortex mcp --help` lists, for example `["mcp", "--tools=nav", "--tools-mode=defer"]`. Deferred tools remain discoverable. For a restricted list, use `--tools=readonly` with `--tools-mode=hide` instead. Check the installed version and any `GORTEX_TOOLS` environment overrides before relying on a preset.

## Enable guidance

[Enable the collection](../../README.md#install-locally) and **Gortex** (`kenson.gortex`). As a human Admin, add **Gortex Guidance** in Global Settings or in a trusted project or session's Settings. The nearest setting applies. If you already added the setting as **Gortex**, keep it. You can rename it from its ⋯ menu. Participant agents with Work on their machine receive the briefing when Code Mode and the `mcp__gortex` tools are available. The prompt section stays in effect across compaction and refreshes when the conversation changes folders.

| Read guidance | Behavior |
| --- | --- |
| Enforce Gortex (default) | Gortex can block direct file reads and ask the agent to use its MCP tools instead. |
| Enrich results | Add relevant context to tool results. |
| Suggest Gortex | Remind agents to use Gortex without blocking direct file reads. |
| Require consultation | Gortex can allow direct file reads after the agent consults the graph. |
| Briefing only | Skip tool hooks. Keep the briefing and MCP tools. |

Gortex decides which calls to block or annotate. Guidance applies to direct and nested calls. A note for a call inside Code Mode goes to the model alongside the script result, without changing the script's data. Review actual edits in Roam's Changes pane. There is no separate diff renderer.

Try asking: “Use Gortex to find the callers of `parseConfig` in this checkout.” To inspect the tools without running a query, use Code Mode:

```js
return await api("mcp__gortex")
```

If the namespace is missing, check the session's **Settings → mcp.json**, the server name and the machine's PATH. Hiding **Gortex Guidance** removes the hooks, not the MCP connection. Disable the server in its file to remove graph access. Disabling a machine file affects its other servers too.

## Privacy and failures

Use only a trusted executable, machine and repository. Gortex may have access to other indexed repositories. The graph tools have their own permissions and run independently of this setting. The plugin starts `gortex hook --agent=pi` without a shell in the conversation's folder. It sends the folder and session ID, plus relevant file paths, read ranges, graph selectors or **shell command text** on stdin. Never put secrets in commands. The hook adapter skips file bodies, edit patches, Code Mode source and unrelated plugin arguments. Gortex's replies and graph results can reach the model and transcript.

This is guidance, not an access control boundary. Without graph tools, ordinary coding tools work as usual. A failed MCP call with a tool execution error suspends read guidance in that conversation until a successful graph call. Missing programs, cancellation, invalid replies and hook failures don't deny a call. Hooks have a five-second timeout and 64 KiB input and output limits. The plugin caps orientation at 16,000 characters and attached notes at 4,096 per result.

`npm test` uses a synthetic executable in an isolated home with Roam's real MCP transport and scripted agent. `npm run test:page` checks role-dependent settings, period selection and confirmation controls in headless Chromium. `BROWSER_TEST=1 npm test` also opens the dashboard in an isolated Pi. Tests use a fake CLI for all repository changes and need no running Gortex daemon.
