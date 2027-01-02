# Roam Tools

Native [Pi Roam](https://pi.dev/) plugins:

- [Brave Search](plugins/brave-search/README.md) — Search the web and read public articles as Markdown. Reading works without a Brave account.
- [Browser Tools](plugins/browser-tools/README.md) — Drive headless Chromium with human approval for visible login windows.
- [Codex Quota](plugins/codex-quota/README.md) — See weekly subscription quota remaining and time to reset in the composer footer.
- [Device Sign-In](plugins/device-sign-in/README.md) — Scan a QR code or paste a one-time device link inside an installed Home Screen web app.
- [Dictation](plugins/dictation/README.md) transcribes English speech live on the Mac running Pi. Review the text in your draft before sending.
- [Gortex](plugins/gortex/README.md) adds an owner dashboard for indexes and token savings, plus repository briefings and read guidance alongside Roam MCP.
- [Ponytail](plugins/ponytail/README.md) adds coding guidance to agent prompts with a choice of intensity per project or session.
- [Session Stats](plugins/session-stats/README.md) — See the latest and recent average output tokens per second in the composer footer.
- [Slack Reader](plugins/slack/README.md) — Search Slack workspaces, read channels, DMs and threads, and download files.
- [Subagent Policy](plugins/subagent-policy/README.md) lets you choose OpenAI Codex model families and thinking levels by task, with project and session overrides.
- [Terminal Typography](plugins/terminal-typography/README.md) — Choose a local font, size and programming ligatures for the Terminals pane.
- [Vim Motions](plugins/vim-motions/README.md) adds optional Vim editing to desktop messages. Enter adds a line in Insert mode and sends in Normal mode.
- [Worktrees](plugins/worktrees/README.md) manages Git worktrees and starts project sessions in new or existing checkouts.

## Skills

- [Research](skills/research/SKILL.md) — Check sources with Brave Search and, when needed, headless Browser Tools. Maintain indexed Markdown notes.
- [Planning](skills/planning/SKILL.md) — Plan and carry multi-session initiatives using dependency-linked tickets in a local or configured external store.
- [Bruno](skills/bruno/SKILL.md) — Build and test OpenCollection YAML API collections. Running requests requires the `bru` CLI.

Skills are independent of plugin installation. Copy the skills you want to `~/.config/pi/skills/` on the machine where the session works, or `.pi/skills/` in a project's working folder. Roam does not automatically load this repository's `skills/` directory. For a first user-level installation, from the repository root:

```sh
dest="$HOME/.config/pi/skills"
mkdir -p "$dest"
cp -Rn skills/research skills/planning skills/bruno skills/roam-tools-state.mjs "$dest/"
```

This skips existing files. To update, review differences before replacing copies. Check **Settings → Skills** and type `@` to find a skill. Project skills take precedence over user skills with the same name.

Keep `roam-tools-state.mjs` beside the Research and Planning folders. It uses Node.js to print the project state path, not to create or migrate records. By default the skills use `research/` and `planning/` under `$XDG_STATE_HOME/roam-tools/projects/<folder>-<hash>/` (`~/.local/state` if unset or relative). The hash uses the Git root or, outside Git, the working folder. Different worktrees have separate state. Roam sessions working in the same checkout under the same OS account share those files. Explicit research destinations and [planning store settings](skills/planning/references/ticket-store.md) take precedence. No Pi CLI installation or shared configuration is required.

## Develop

Use Node.js 26.15.1 or newer and npm. The collection targets Pi Roam 1.12.0. Run from the repository root:

```sh
npm ci --ignore-scripts
npm run check     # TypeScript, Biome, Pi Roam plugin validation
npm test          # offline tests, including an isolated Pi and a scripted agent
npm run test:page # UI tests in Chromium; set CHROMIUM_BIN if not detected
```

With Chromium installed as described in [Browser Tools](plugins/browser-tools/README.md#setup), run `BROWSER_TEST=1 npm test` to include headless browser integration tests against local pages.

`npm run format` applies Biome fixes. These commands do not register the collection with your running Pi.

## Install locally

After installing dependencies, add **the repository root** as a folder source on Pi's Plugins page, or run `pi-roam plugin install "$PWD"` from this directory. Only install trusted code: server facets run on your Pi. Review pending changes before **Apply**. Configure each plugin in the workspace where you want it available.

Enable only the plugins you need. Each plugin has its own version, changelog and setup instructions. Roam Tools runs independently of Pi CLI and does not import its credentials or settings.
