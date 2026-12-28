# Codex Quota

Shows the percentage of **weekly subscription quota remaining**, not the percentage used. For example, `Codex 62% · resets 2d 3h`. Phones and narrow panes show only the percentage. Hover for the provider name and reset time. This works independently of the model selected in the session and of Session Stats.

## Setup

Enable **Codex Quota** (`kenson.quota`) in Plugins. Use Roam's **OpenAI Codex** subscription sign-in, not an API key or the separate **OpenAI** provider. If you already manage an OpenAI Codex login in Roam, no additional login is required. Otherwise use **Settings → + New → Model provider → OpenAI Codex**. As with any model provider, choose where to add it carefully: sessions inheriting it may be able to use its models.

The footer picks the nearest visible OpenAI Codex provider you manage. Only people with **Manage** on the provider at its home can read the quota. No agent tools, new credential store or Pi CLI configuration. To stop polling, turn off this plugin.

## How it works

While a footer is connected, the server uses the built-in provider's refreshed OAuth authorization to request `https://chatgpt.com/backend-api/wham/usage` immediately and every five minutes. Sessions sharing the provider share the poller. The token and account header go only to ChatGPT, without redirects. Only remaining percentage and reset time go to the page; nothing is saved. The countdown updates each minute.

As in the CLI footer, green means at least 14 percentage points left per day to reset, amber at least half that, and red below that. Without a reset time, green means over 50%, amber 20–50%, and red under 20%.

`Codex —` means loading or unavailable, **not** zero. The usage endpoint is undocumented; it may change or omit the weekly window. Missing or expired data, a login needing renewal, and provider configurations requiring model-specific authorization can also produce this state. The plugin never substitutes a shorter limit or a token estimate.

`npm test` covers synthetic usage responses, pacing and isolated Roam permissions. `npm run test:page` covers the footer in headless Chromium. Neither requires a real subscription.
