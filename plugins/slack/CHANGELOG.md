# Slack Reader changes

## [0.2.1]

- Keep workspace lookup available while another Slack request is running.
- Report `cleanupWarning` if a download leaves a staging file behind. Preserve the save result or original error.

## [0.2.0]

- Match the CLI Slack app’s scopes and allow additional permissions. Reconnect with the saved Client ID and the same Slack account.
- Restore workspace listing and selection, private conversations, DMs, search filters, permalink reads, file details and no-overwrite downloads. Reconnect existing public-only grants to request expanded access.

## [0.1.0]

- Add explicit, read-only workspace connections for public-channel search, history and threads using Roam Auth and Secrets.
