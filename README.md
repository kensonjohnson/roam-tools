# Roam Tools

Native [Pi Roam](https://pi.dev/) plugins:

- [Brave Search](plugins/brave-search/README.md) — Search the web and read public articles as Markdown. Reading works without a Brave account.
- [Browser Tools](plugins/browser-tools/README.md) — Drive headless Chromium with human approval for visible login windows.
- [Codex Quota](plugins/codex-quota/README.md) — See weekly subscription quota remaining and time to reset in the composer footer.
- [Session Stats](plugins/session-stats/README.md) — See the latest and recent average output tokens per second in the composer footer.
- [Slack Reader](plugins/slack/README.md) — Search and read public Slack channels and threads through an explicitly selected workspace connection.
- [Terminal Typography](plugins/terminal-typography/README.md) — Choose a local font, size and programming ligatures for the Terminals pane.

## Develop

Use Node.js 26.15.1 or newer and npm. The collection targets Pi Roam 1.12.0. Run from the repository root:

```sh
npm ci --ignore-scripts
npm run check     # TypeScript, Biome, Pi Roam plugin validation
npm test          # offline tests, including an isolated Pi and a scripted agent
npm run test:page # UI tests in Chromium; set CHROMIUM_BIN if not detected
```

`npm run format` applies Biome fixes. These commands do not register the collection with your running Pi.

## Install locally

After installing dependencies, add **the repository root** as a folder source on Pi's Plugins page, or run `pi-roam plugin install "$PWD"` from this directory. Only install trusted code: server facets run on your Pi. Review pending changes before **Apply**. Configure each plugin in the workspace where you want it available.

Each directory under `plugins/` owns a manifest, facets, documentation and tests. See [MIGRATION.md](https://github.com/kensonjohnson/roam-tools/blob/main/MIGRATION.md) for the roadmap, not a list of installed features.
