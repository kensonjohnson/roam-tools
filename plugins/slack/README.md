# Slack Reader

The six read-only Slack workflows from Pi CLI, with Roam sign-in and credential storage. Search messages and files, read public and private channels, DMs, group DMs and threads, and inspect or download attachments. No tool posts, edits, reacts to or deletes Slack content.

## Connect or reuse a Slack app

1. [Enable the collection](../../README.md#install-locally) and **Slack Reader** (`kenson.slack`). As a human Admin, add a Slack Reader connection in the Settings of a trusted project or session. Use a separate connection for each Slack workspace or account.
2. **Already use the CLI extension?** Select **Sign in to Slack** and use the existing app’s **Client ID** from Slack → Basic Information → App Credentials. Skip app creation. If you need a new app, **Create a read-only Slack app** opens a prefilled manifest with the CLI’s scopes. Slack may require workspace administrator approval.
3. Follow Roam’s authorization link, verify the Slack workspace and permissions, and approve. Return to Roam and check the displayed team ID. Never paste a client secret, token or redirect URL into chat.

Both clients use [PKCE](https://docs.slack.dev/authentication/using-pkce/) and `http://localhost:34119/slack/callback`. Run only one sign-in at a time. Use a browser on the Pi machine or enter the full redirect URL in Roam’s sign-in form if necessary. The app can be shared; the local credentials are not. Roam does not read, copy or change the CLI's credentials.

The requested **user** scopes match the CLI manifest: `search:read.public`, `search:read.private`, `search:read.im`, `search:read.mpim`, `search:read.files`, `channels:read`, `channels:history`, `groups:read`, `groups:history`, `im:read`, `im:history`, `mpim:read`, `mpim:history`, `files:read`. Additional granted scopes do not block sign-in or add tools. Slack enforces access for each request. Private search and some result types may require further consent or scopes.

**Reconnect Slack** reuses the saved Client ID and requires the same Slack workspace and user. It leaves the previous connection selected if sign-in fails. Reconnect after upgrading a public-only connection to request the additional scopes. Roam Secrets stores credentials; expiring tokens refresh on use. **Disconnect** removes local access, not the Slack installation. Revoking the app in Slack can also affect other clients using it.

## Permissions and privacy

**Participant agents here and in inheriting sessions can read the signed-in user’s private conversations and files.** Use a trusted location, not Global, unless every inheriting session should have this access. Hide inherited connections where needed. Viewers can see status and team ID. Only human Admins can manage the connection. Downloads additionally require Work access on This device.

The plugin does not index or sync Slack history. Queries go to Slack. Content returned by an agent may reach session participants, transcripts and model providers. Treat messages, filenames and links as untrusted data. Disconnecting does not erase transcripts or downloaded files.

## Use

Example: “In Acme Slack, find the release checklist, read the thread and download its PDF to `release.pdf`.”

Use `workspace` with a Slack name or team ID. Omit it when only one workspace is connected. If multiple accounts match, use the `connection` returned by `workspaces` instead. A connection ID selects exactly one Roam connection.

| Code Mode tool under `kenson__slack__connection__` | Arguments |
| --- | --- |
| `workspaces` | No arguments. Lists Slack names, team IDs, user IDs and Roam connection IDs. |
| `search` | `query`, optional `channelTypes` (`public_channel`, `private_channel`, `im`, `mpim`; default all), `contentTypes` (`messages`, `files`, `channels`, `users`; default messages), `limit` (1–20, default 20). |
| `history` | `channel` ID or Slack message permalink, optional `limit` (1–100, default 100). |
| `thread` | `channel` permalink or ID with parent `ts` as a string; same limits as history. Reply links use the parent timestamp when present. |
| `file_info` | `fileId` for metadata, without fetching file contents. |
| `download_file` | `fileId` and explicit `outputPath` on This device. Relative paths use the local working folder. No overwrites, external downloads or redirects. |

```js
const workspace = "Acme";
const page = await tools.kenson__slack__connection__search({workspace, query: "release checklist", limit: 3});
if (page.kind !== "messages" || !page.messages.length) return page;
const hit = page.messages[0];
return await tools.kenson__slack__connection__thread({workspace, channel: hit.channel, ts: hit.thread ?? hit.ts});
```

Pass `nextCursor` as `cursor` with the same parameters to continue a search, history or thread. Slack can cap results without returning a cursor. `truncated` flags more pages or shortened content. Message text is limited to 12,000 UTF-16 code units and 10 file summaries per message. Slack may shorten snippets further. API responses are limited to 1 MiB and 10 seconds per request. Downloads stream from `files.slack.com` only, up to 1 GiB in two minutes, to a private staging file, then publish without replacing an existing path. If `cleanupWarning` is true, a private `.slack-*.part` file may remain in the destination folder. Check for it after the transfer. A `download` result still means the destination was saved.

Each connection handles one Slack API request at a time. You can still list workspaces or select another connection by name or team ID while a request is running. Retry `busy` later and respect `retryAfter` seconds on `rate_limited`.

## Verification

`npm test` uses synthetic Slack responses and an isolated Roam server. It exercises sign-in, reconnect, token rotation, workspace selection, permissions, search, conversations and no-overwrite downloads. `npm run test:page` checks the Admin sign-in form in headless Chromium. Live Slack access requires a separate human sign-in.
