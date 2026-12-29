# Gortex

Use [Gortex](https://github.com/zzet/gortex) to find symbols, callers and code before reading whole files. Roam runs the graph tools through its built-in MCP support. This plugin adds the repository briefing and read guidance from Gortex's [Pi hook protocol](https://github.com/gortexhq/pi). It doesn't load the CLI extension or read its settings.

## Connect the tools

1. On the machine where the agent works, check `gortex version` and `gortex repos`. Use Gortex 0.61.2 or newer with the Pi hook bridge. Choose a repository you already index. This plugin never calls `track` or `untrack`.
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

[Enable the collection](../../README.md#install-locally) and **Gortex** (`kenson.gortex`). As a human Admin, add **Gortex** in the trusted project or session's Settings. The nearest setting applies. Participant agents with Work on their machine receive the briefing when Code Mode and the `mcp__gortex` tools are available. The prompt section stays in effect across compaction and refreshes when the conversation changes folders.

| Read guidance | Behavior |
| --- | --- |
| Deny (default) | Honor Gortex's request to block a read and show its reason. |
| Enrich | Ask Gortex for extra context alongside results. |
| Nudge | Ask for reminders to use graph tools. |
| Consult first | Let Gortex unlock reads after graph consultation. |
| Briefing only | Skip tool hooks. Keep the briefing and MCP tools. |

Gortex decides which calls to block or annotate. Guidance applies to direct and nested calls. A note for a call inside Code Mode goes to the model alongside the script result, without changing the script's data. Review actual edits in Roam's Changes pane. There is no separate diff renderer.

Try asking: “Use Gortex to find the callers of `parseConfig` in this checkout.” To inspect the tools without running a query, use Code Mode:

```js
return await api("mcp__gortex")
```

If the namespace is missing, check the session's **Settings → mcp.json**, the server name and the machine's PATH. Hiding **Gortex** removes the hooks, not the MCP connection. Disable the server in its file to remove graph access. Disabling a machine file affects its other servers too.

## Privacy and failures

Use only a trusted executable, machine and repository. Gortex may have access to other indexed repositories. The graph tools have their own permissions and run independently of this setting. The plugin starts `gortex hook --agent=pi` without a shell in the conversation's folder. It sends the folder and session ID, plus relevant file paths, read ranges, graph selectors or **shell command text** on stdin. Never put secrets in commands. The hook adapter skips file bodies, edit patches, Code Mode source and unrelated plugin arguments. Gortex's replies and graph results can reach the model and transcript.

This is guidance, not an access control boundary. Without graph tools, ordinary coding tools work as usual. A failed MCP call with a tool execution error suspends read guidance in that conversation until a successful graph call. Missing programs, cancellation, invalid replies and hook failures don't deny a call. Hooks have a five-second timeout and 64 KiB input and output limits. The plugin caps orientation at 16,000 characters and attached notes at 4,096 per result.

`npm test` uses a synthetic executable in an isolated home with Roam's real MCP transport and scripted agent. `npm run test:page` checks Admin and Participant controls in headless Chromium. Neither needs a running Gortex daemon.
