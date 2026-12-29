# Subagent Policy

Enable **Subagent Policy** (`kenson.delegation`, off by default) on the Plugins page. This is a Pi-wide preference. No setting to add and no policy text to paste. Remove any duplicate Global Instructions once you switch over.

For conversations with the spawn tool and an available OpenAI Codex account, the plugin suggests explicit model choices for subagents:

- Luna at medium thinking for research and exploration.
- Sol at high thinking for implementation, testing and regular reviews.
- Astra at high thinking for architecture, hard debugging and critical reviews.

The policy in `plugins/subagent-policy/policy.ts` selects the newest numbered model in each family supporting that thinking level, falling back to another family from the same provider. A missing match omits the suggestion. User preferences take priority. Try asking the agent to delegate a review and explain its choice.

Roam supplies the account and model IDs through the agent's existing Use grant. Only selected IDs and thinking levels enter the prompt. No credentials, tasks or history are read. The plugin has no tool hooks and cannot enforce a choice or change the main agent's model. Switching it off removes the section.
