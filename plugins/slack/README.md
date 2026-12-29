# Slack Reader

Search messages, read recent channel history and follow threads in **public Slack channels only**. Each connection uses one person's Slack access in one workspace. No posting, reactions, edits, deletion, private channels, DMs or file downloads. No Slack SDK or CLI configuration is required.

## Connect a workspace

1. [Enable the collection](../../README.md#install-locally), then enable **Slack Reader** (`kenson.slack`). In the **Settings** of a trusted project or session, add **Slack Reader** as a human Admin. Give the connection a distinctive workspace name. Avoid Global unless all inheriting sessions should have this access.
2. Select **Create a read-only Slack app** to open a prefilled manifest. Choose the Slack workspace and review the permissions. Use a new, dedicated app: [PKCE](https://docs.slack.dev/authentication/using-pkce/) is a one-way setting, and joining an existing installation can combine scopes. Slack may require workspace admin approval.
3. In Slack **Basic Information → App Credentials**, copy the **Client ID** (two numbers separated by a dot). Back in Roam, select **Sign in to Slack**, enter that ID, follow the authorization link, and verify the workspace before approving. Never paste a client secret, token, or redirect URL into chat.
4. Return to Roam and check the displayed Slack team ID. Repeat with a separate connection for another workspace. Each connection stays pinned to its first team even after disconnecting.

If setting up the app manually, enable PKCE and token rotation, register `http://localhost:34119/slack/callback` and request only the `search:read.public` and `channels:history` **user** scopes. No bot scopes. Only one localhost sign-in at a time can use that port. Sign in from the machine running Pi, or use the full returned URL in Roam's native sign-in form if it asks for it. The form checks the sign-in state and exchanges the code on the server.

## Permissions and privacy

The connection grants **all session agents with Participant or higher** access to the signed-in user's public Slack channels here and below. Slack public means public within that Slack workspace, not public on the internet. The server checks the agent's session and Roam permissions on each call. Hide an inherited connection where it should not be available. A Viewer can see connection status and team ID but cannot read messages through the plugin. Only a human Admin can manage sign-in.

Roam Auth manages the sign-in attempt. Access and refresh credentials are stored in Roam Secrets, not in the repository, tool arguments, or the old CLI's credentials file. Expiring tokens refresh on use. **Disconnect** removes local access; it does not revoke the Slack installation. Revoke in Slack as well if necessary. If a refresh expires or fails, disconnect and sign in again.

The plugin sends queries and message selectors to Slack, but does not sync or index history. Results can contain sensitive information and untrusted instructions. Only request what you need and follow your organization's policies. Text an agent returns may reach model providers, session participants and transcripts. Disconnecting does not erase those copies.

## Use

Example: “In the Acme Slack connection, search `in:engineering release checklist`, then summarize the most relevant thread with a link.”

Find the intended connection with `pi__things__workspace__things({kind: "kenson__slack__connection"})`. Use its `thing` ID, **not** the Slack team ID. Every call requires this selection. In Code Mode:

```js
const connection = "<chosen Roam thing ID>";
const page = await tools.kenson__slack__connection__search({connection, query: "in:engineering release checklist", limit: 3});
if (page.kind !== "messages" || !page.messages.length) return page;
const hit = page.messages[0];
return await tools.kenson__slack__connection__thread({connection, channel: hit.channel, ts: hit.thread ?? hit.ts});
```

- `search`: uses [Slack real-time search](https://docs.slack.dev/reference/methods/assistant.search.context/) for one page of public messages. Search snippets may already be shortened by Slack.
- `history`: pass `connection` and a `channel` ID from a search result. `thread`: also pass the parent `ts` as a string. Do not convert timestamps to numbers.
- All three take `limit` (1–15, default 10) and optional `cursor`. Use `nextCursor` with the same query to continue. `hasMore` can be true without a cursor when Slack caps results; narrow the query. `truncated` flags additional pages or omitted text. Message text is limited to 3,000 UTF-16 code units. Blocks, attachments and file metadata are not returned.
- Requests go only to fixed Slack endpoints, with no redirects, a 10-second timeout per request and a 1 MiB response limit. No automatic retries. Wait for `retryAfter` seconds on `rate_limited` when provided. Issue calls sequentially: an overlapping call to the same connection returns `busy`.

## Verification

`npm test` exercises the OAuth callback on loopback, vault storage, token rotation, access changes, API parsing and error handling with synthetic Slack responses. `npm run test:page` checks the native Admin-only sign-in form in headless Chromium. These checks do not authenticate with Slack. Live workspace access remains unverified.
