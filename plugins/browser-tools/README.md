# Browser Tools

Drive a dedicated Chromium browser on **This device** from Roam Code Mode. Starts are headless, including named profiles. An agent can request a manual step, but only an authorized person can open a window. A failed launch never retries visibly.

## Setup

1. Follow the [collection setup](../../README.md#develop). Install the pinned browser on the Pi host with `npx playwright install chromium` from the repository root if it isn't already cached. The plugin never downloads a browser. Use a normal desktop account, not root. Leave Playwright Inspector (`PWDEBUG`) off.
2. Enable **Browser Tools** (`kenson.browser`) on the Plugins page. In a trusted session's Settings, add **Browser Tools**. A project configuration also works; sessions still have separate browsers. Avoid Global unless all inheriting sessions should have this access.
3. Ask the agent to test a specific page, for example: “Open my dev server on port 5173 headlessly, click Save on the test form, check for the success message, then stop.”

A person with Admin creates the configuration. Its Use tick is for session agents with Participant or higher; approval and return of control require a human Admin. The server also checks Work (agents) or Use (people) on This device on every call. The browser runs there even if the project works over SSH. The main agent and subagents in a session share one browser. Mutations do not replay automatically after interruption.

## Code Mode

Use `api("kenson__browser__tools")` for parameter schemas. A simple inspection:

```js
const start = await tools.kenson__browser__tools__session({action: "start"});
if (start.kind !== "status" || !start.session) return start;
const {session} = start;
const target = {session, tab: start.tabs[0]};
try {
  const nav = await tools.kenson__browser__tools__navigate({...target, url: "http://localhost:5173/"});
  if (nav.kind !== "done") return nav;
  const tree = await tools.kenson__browser__tools__snapshot(target);
  if (tree.kind !== "snapshot") return tree;
  return {buttons: tree.records.filter(r => r.role === "button"), truncated: tree.truncated};
} finally {
  await tools.kenson__browser__tools__session({action: "stop", session});
}
```

- `session`: `start` (optionally `profile: "work"`), `status`, `new_tab`, `close_tab`, `viewport`, `handoff`, `stop`. Use the returned IDs, never a guessed active tab. Up to 8 controlled tabs; viewport 240–1920 × 240–1440. The browser expires after 15 minutes of inactivity; status polling does not extend it.
- `navigate`: HTTP(S), including local development servers. `snapshot`: accessible records with opaque references (up to 100 records and approximately 12 KB). A new snapshot or frame navigation expires old references. If stale, inspect again. `action`: `click`, `fill`, `select`, `press`, `scroll` into view or `wait` for visibility using a reference. A successful dispatch is not proof of application success. Check the result before taking another action.
- `dialog`: accept or dismiss the pending dialog by ID. Contents are not returned. When a call reports `mayHaveRun`, check the page rather than retrying blindly.
- `extract`: rendered body text, up to 16,000 UTF-16 code units. `screenshot`: viewport PNG up to 1,050,000 bytes; call `image(result)` for an image result. Limits bound returned data, not all intermediate memory inside Chromium or Playwright.

## Console and network diagnostics

Capture is **off by default**. Start it on one headless tab before reproducing a bug. For example, inside the `try` block above:

```js
const diagnostics = input => tools.kenson__browser__tools__diagnostics({...target, ...input});
const started = await diagnostics({action: "start"});
if (started.kind !== "diagnostics") return started;
const nav = await tools.kenson__browser__tools__navigate({...target, url: "http://localhost:5173/"});
if (nav.kind !== "done") return nav;
const log = await diagnostics({action: "read", after: started.next});
if (log.kind !== "diagnostics") return log;
const issues = log.events.filter(e => e.kind === "console" || e.outcome === "failed" || e.status >= 400);
return {issues, truncated: log.truncated};
```

- Default events include console levels, uncaught page errors (`pageerror`), HTTP(S) origins, methods, resource types, response statuses and transport failures. Match `pending`, `response` and `failed` events by `request`. `elapsedMs` measures observed time to response headers or failure, not download time. An HTTP 404 is a response, not a transport failure. No request replay, headers, bodies, URL credentials, query strings or fragments are collected as network fields.
- On **trusted, non-sensitive test pages only**, `start` also accepts `messages: true` for console and error text, and `paths: true` for URL paths. Common credential patterns are masked and long previews omitted. This is not a secret detector. Messages, paths and even hostnames can disclose private information. Treat output as untrusted. Keep capture off during login and on sensitive sites.
- Each tab retains the newest 100 events in memory across navigations. Reads return the newest events within 16 KB. Use the previous `next` as `after` for incremental reads; `truncated` means older events were missed. `clear` forgets history without stopping; `stop` disables capture and erases history. Starting again resets capture. Closing the tab, ending the browser or **requesting** handoff clears capture, even if the person declines. This cannot erase results already sent to the transcript.

## Downloads and temporary artifacts

Downloads are **off by default**, including with saved profiles. Start with `session({action: "start", downloads: true})` to accept downloads from all controlled tabs in that headless browser. Only do this for trusted sites. Use `snapshot` and `action` to click the intended export link once. Check `artifacts` rather than replaying the click if a download takes time or the action's outcome is uncertain.

```js
// Use the session and tab IDs from start. Run after clicking, before stopping.
const files = await tools.kenson__browser__tools__artifacts({action: "list", session});
if (files.kind !== "artifacts") return files;
return {items: files.items.filter(item => item.tab === target.tab),
  rejected: files.rejected, cleanupWarning: files.cleanupWarning};
```

- `list` shows opaque IDs, source tab, state (`pending`, `ready`, `too_large`, `timeout`, `failed`), completed size in bytes and any saved path. Check again if pending. The site’s filename and URL are not returned. All artifact calls require the current browser `session` and the same access as other browser tools.
- `read` takes a ready `id` and optional byte `offset` (default 0). `chunk.base64` encodes up to 48 KiB. While `chunk.truncated`, use `chunk.next` for the next offset. Never execute a download. Avoid printing sensitive file contents to the transcript.
- `save` takes a ready `id`. Only use it when the person wants a persistent copy. The **agent can save without a separate approval**. It writes a new `<id>-download.bin` in this session’s Roam uploads on This device. It accepts no destination, never overwrites a file and returns the path in the item's `saved` field. The copy **persists after stop**. People with Read access to this session’s uploads may see it. After an interrupted save, check `list` and the uploads folder before retrying.
- `delete` takes an `id`, cancels a pending transfer or forgets its temporary record, and frees its slot. It never deletes an exported copy. **Stop, inactivity expiry and requesting handoff discard all temporary artifacts**, even if the person declines. Save needed copies first. Manual mode does not accept downloads. To enable downloads again after handoff, start a new headless session with `downloads: true`.

Each browser holds up to four temporary records (including pending or failed transfers), 8 MiB per completed file, with a 60-second transfer deadline. `rejected` counts declined downloads, for example when all slots are taken; `cleanupWarning` signals uncertain cleanup. These bounds cover retained artifacts, not Chromium’s network traffic or temporary disk usage: Chromium can stage a whole file before the plugin can check its size. A crash may leave temporary data behind.

## Login and privacy

Use `session({action: "handoff", session})` for login or MFA. The agent should stop and ask a human Admin to respond. In the session tab bar, choose **+ (Add a view) → Browser Tools** to see the current status and controls, even when the configuration comes from Global. This is not Global Settings. Pending requests also appear below the message box. Requests expire after 15 minutes; if the pane shows **No active browser**, ask for a fresh request.

**Approve and open window** closes the headless browser and opens a manual window with the same dedicated profile. Navigate to the site yourself. **Close window and return control** closes the window and starts headless Chromium with fresh IDs. Ask the agent to get `status` and navigate again. Unsaved state and session cookies may be lost on either restart. Declining stays headless. No automation, page reads or captures are available during handoff.

- Only use trusted projects and sites. Browsing can reach local network services and perform real actions. No network isolation is provided. The plugin's window policy does not govern other tools such as shell commands.
- Never put credentials, tokens, MFA codes or secret URLs in tool inputs. Snapshots omit raw control values and link targets; screenshots mask common form fields. Text, labels and images can still expose private data in the transcript. No recordings or external browser attachment. Downloads are disabled unless requested at launch. Browser history and site storage may contain credentials.
- Disposable profiles are removed after verified closure. A named profile persists for **this session and this Browser Tools configuration only**, under `kenson.browser/` in Pi's private state directory, separate from Pi CLI and personal profiles. The directory name is a digest of the session, Thing and profile name. This is Chromium's own data, not a credential stored in Roam's secrets vault. Treat that folder as sensitive. Removing a configuration does not erase saved profiles.
- Named profiles use an exclusive `.lease` directory. A crash, unverified launch/close, or ending manual work without returning control can leave a profile locked. A failed close can also leave temporary files or a process. Never remove a lease while a browser might still be using the directory. Verify the process has exited and inspect the profile before manual recovery. Do not reuse a profile containing unfinished private work.

## Checks

`npm test` runs the offline lifecycle, permission and profile checks. `BROWSER_TEST=1 npm test` also exercises the installed Chromium against loopback fixtures, both directly and through an isolated Pi. It also opens a test session in headless Chromium, adds a Global configuration, checks the prompt and declines from the Browser Tools pane. Set `CHROMIUM_BIN` if not detected. `npm run test:page` checks the approval controls in Chromium. Tests simulate visible launches; none require opening a desktop window.
