# Worktrees

Start a regular Roam session in a new or existing Git worktree without moving your other sessions or changing the project's default folder.

## Setup and use

Enable **Worktrees** (`kenson.worktrees`) in Plugins. The project's machine needs Git with support for `git worktree list --porcelain -z`. Set the project's folder to a working tree or a directory inside one.

1. On the project you want, choose **New… → Recommended here → Session in worktree**. The same dialog opens from **Manage worktrees…** on the project menu or from **Cmd+K** in that project or one of its sessions.
2. Select an existing checkout and choose **Create session**, or select **New worktree**.
3. For a new worktree, enter a branch name, choose a local or remote-tracking base and check the suggested session name and destination. **Create worktree and session** starts the new branch at the displayed commit. It does not fetch changes.
4. Roam opens the session at the checkout root on the project's machine. It sends no message.

**Session in worktree** is a shortcut, not a new type of session. Closing the dialog before you submit creates nothing. Roam may also list the shortcut under **Places** outside a project. There it only shows how to start from a project.

### Find a session

Each worktree lists the project sessions you can open that use its folder or a subfolder on the same machine. **Subagent only** means the main conversation works elsewhere. Select a session name to recheck the match and open it. Use **Refresh** after moving a session or changing access. The copy icon copies the path on the project machine.

This list cannot tell you a checkout is unused. It omits archived, inaccessible and other projects' sessions. Activity reports can lag and do not rule out queued work. Listings are bounded to 128 visible sessions and 256 matched rows. Incomplete project scans show a warning instead of blocking Git discovery. A session stores a folder, not a history of checkout identities. If a folder is missing, unverifiable or changed, check the original branch and folder on the correct machine before resuming. A new checkout at the same path may look like a match. The plugin never changes a session's location to fix it.

### Remove a worktree

1. Select **Remove** beside a linked worktree. Review the branch, folder, local changes and related sessions. This step does not remove files or start workers. The main checkout has no Remove action.
2. Choose whether to archive related sessions after removal. This is on by default and applies to the **whole session**, even if only a subagent works there. Uncheck it to leave sessions open with their original locations.
3. Confirm with **Remove worktree**. Only this step checks for pending work. It can start workers for the listed sessions, which may resume unfinished work. Browsing, reviewing and cancelling before submission do not start workers.

The review compares the selected commit with the current main checkout, not necessarily your intended merge target. Git runs without user and system configuration, so a globally ignored file may appear as untracked. Both block removal.

The server checks the current visible matches and refuses removal if a main agent or subagent is working, a task or submission is pending, or a check fails. Each session reports only whether it has work. The plugin doesn't read transcripts or monitor queues in the background.

Git runs `worktree remove` without force. The checkout must be clean, unlocked and on a named branch. Main checkouts, the project folder, overlapping checkouts, ignored or untracked files, submodules and unsupported index or repository settings block removal. If Git succeeds but archiving fails, archive any remaining sessions from the project. Don't repeat removal.

This is a point-in-time check, not a lock. Coordinate with people using the folder outside the visible project, and avoid starting new work or changing files during removal. Git status does not account for every special filesystem entry, such as empty directories. Back up anything you need first. Worktrees never restores sessions or redirects them. Before reopening a session or restoring it from the archive, verify its machine, folder and branch, including subagent locations. Restoring can resume pending work.

### Where new worktrees go

For a repository named `example`, the branch `feature/search` previews as `~/Developer/worktrees/example/feature-search`. The branch keeps the slash. Only the directory name changes.

Edit **Worktree root** for this creation to use a different folder under the machine's home, for example `~/Code trees`. Use `~/` and forward slashes. The plugin refuses hidden folders, symlinks, reserved names and destinations inside this repository's checkouts or Roam data. It won't reuse an existing destination, even an empty directory. An existing repository folder must contain a verified linked checkout of this repository. If two projects share a basename or two branches would map to the same folder, choose a different root.

### If something goes wrong

- **Refresh** reads Git again. If the selected base moved, review its new commit before resubmitting.
- If Git created the checkout but the session failed, check the project for a session first. **Retry session only** rechecks the checkout and skips Git creation.
- If the outcome is unknown, refresh the list and inspect the project, branch and destination. Select the existing checkout if it was created. Closing the dialog after submission cannot undo a write. A failed operation can leave a directory or branch behind. The plugin never deletes them to roll back.

## Access and privacy

Only people who can create sessions in the project, read its session defaults and use its machine can list, create, verify and remove checkouts. Session archiving also requires Roam's permission to archive in the project. The server checks access and runs Git on that machine. Before creation it checks Git's active system, user and repository settings for required filters and inspects the selected tree's file attributes. It does not send those settings or file names to the page. No agent tools, credentials, external service or separate worktree registry are required.

The list shows full paths, including paths outside the project, branch names, detached commits and status. A session uses Roam's normal sharing rules. People who can read it may gain access to files in its working folder. Check project sharing before starting a session in a sensitive checkout.

## Limits

- Git creation requires a writable home, canonical paths and exclusive directory creation on the project machine. There is no fallback to the local machine. Archiving or deleting a session leaves Git alone.
- The base picker uses branches already known to Git on that machine, not tags or arbitrary revision expressions. New worktrees require a base commit. Hooks and external helpers are disabled. Create the checkout separately with your trusted Git setup if it requires a content filter, uses sparse checkout, repository-local includes or per-worktree settings, or has a bare main repository. The filter check uses settings active in the source checkout. If you switch filters by branch or folder, use Git directly. You can then select the existing checkout in Roam.
- **Locked** is Git's protection against moving or pruning the worktree. It does not mean the folder is read-only. **Clean** is not a deletion safety check. Status skips ignored files and changes inside submodule working directories. Configured filters are disabled.
- Git output is bounded. Worktree and branch listings stop at 128 checkouts, 1,024 refs or 256 KiB of output. Removal also checks up to 2 MiB of Git index listing. When required filters are configured, the check needs Git with `check-attr --source` and limits the tree listing to 2 MiB. An incomplete check blocks creation. Missing, stale or unverifiable checkouts appear as unavailable when Git can still list them. Git verification and Roam session creation are separate operations. Use a trusted worktree root. Don't move or replace folders during creation. The filesystem checks and Git's writes are separate operations.
