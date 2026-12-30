# Subagent Policy

Suggest a model family and thinking level for each kind of subagent work. The plugin does not decide when to delegate, intercept calls, change the main model or override an explicit request.

## Set up

1. Sign in to **OpenAI Codex** in Roam and allow the session's agents to use it. Enable **Subagent Policy** (`kenson.delegation`, off by default) in Plugins.
2. In **Global Settings → + New → Subagent Policy**, create the policy. You can also start in a project or session.
3. Pick a family and thinking level for each row. Settings shows the model ID that matches the current catalog.

**Upgrading from 0.1:** Create the Thing once. Enabling the plugin alone no longer injects recommendations.

| Task | Default family | Thinking |
| --- | --- | --- |
| Research & exploration | Luna | Medium |
| Implementation & testing | Sol | High |
| Code review | Sol | High |
| Architecture & design | Astra | High |
| Complex debugging | Astra | High |

## Override a single choice

Open the inherited policy in a project or session and select **Override here**. For example, change Code review to Astra and leave Thinking on **Inherit**. A later Global change to review thinking reaches this project, but the family stays Astra. A session can override either field again. Select **Inherit** to clear just that field, or **Default** where there is no parent policy.

Use **Disable here** to hide the inherited policy. Without an applicable policy, an eligible signed-in account or the subagent spawn tool, no section is added. To try it, ask: “Delegate a code review and tell me what model you chose.”

## Resolution and access

The plugin discovers numbered `gpt-<version>-<family>` models on OpenAI Codex accounts. It chooses the latest version supporting the requested thinking level. If none matches, Settings labels the fallback: Luna and Astra try Sol first, then each other. Sol tries Astra, then Luna. Other families try Sol, Astra and Luna in order. If no compatible model exists the recommendation is omitted, not downgraded. Settings previews the current session's catalog or the catalog for new sessions at that place. Different grants can change what a session can use.

Human Admins create and edit policies. Participants can use them. Roam stores only local field choices. The worker uses existing session grants and puts the chosen provider ID, model ID and thinking level into a stable prompt section. It reads no credentials, tasks or conversation history and makes no model requests.
