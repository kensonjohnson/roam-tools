import { type Context, pathBelow } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { Listing, Related } from "./contract.ts";
import type { VisibleSession } from "./sessions.ts";

type Project = Pick<Listing, "machine" | "checkouts">;

async function locate(
	env: ExecutionEnv,
	folder: string,
	rows: Listing["checkouts"],
	ctx: Context,
): Promise<Pick<Related, "root" | "issue"> | undefined> {
	const match = (path: string) => rows.find((row) => pathBelow(row.folder, path) !== undefined);
	const original = match(folder);
	const root = original?.folder ?? "";
	const resolved = await env.canonicalPath(folder, ctx);
	if (!resolved.ok) return { root, issue: resolved.error.code === "not_found" ? "missing" : "unknown" };
	const current = match(resolved.value);
	if (original && current !== original) return { root, issue: "conflict" };
	if (!current) return; // An existing custom folder is not evidence of a lost worktree.
	const info = await env.fileInfo(resolved.value, ctx);
	if (!info.ok) return { root: current.folder, issue: "unknown" };
	if (info.value.kind !== "directory" || (original && folder !== resolved.value))
		return { root: current.folder, issue: "conflict" };
	return { root: current.folder, issue: current.status === "unavailable" ? "unknown" : "none" };
}

export async function associations(
	env: ExecutionEnv,
	{ machine, checkouts }: Project,
	read: () => Promise<VisibleSession[]>,
	ctx: Context,
): Promise<Related[]> {
	const rows = [...checkouts].sort((a, b) => b.folder.length - a.folder.length);
	const checked = new Map<string, Awaited<ReturnType<typeof locate>>>();
	const matches: Related[] = [];
	const before = await read();
	for (const session of before) {
		const byRoot = new Map<string, Related>();
		for (const location of session.locations) {
			if (location.machine !== machine) continue;
			const { folder, main } = location;
			if (!checked.has(folder)) {
				if (checked.size >= 256) throw new Error("Session folder limit reached");
				checked.set(folder, await locate(env, folder, rows, ctx));
			}
			const match = checked.get(folder);
			if (!match) continue;
			const prior = byRoot.get(match.root);
			if (prior) {
				prior.main ||= main;
				if (match.issue !== "none") {
					prior.issue = match.issue;
					prior.folder = folder;
				} else if (main && prior.issue === "none") prior.folder = folder;
			} else
				byRoot.set(match.root, {
					...match,
					main,
					folder,
					name: session.name,
					workspace: session.workspace,
					activity: "unknown",
				});
		}
		// Opening a session can resume its other conversations too.
		if ([...byRoot.values()].some((row) => row.issue !== "none")) {
			for (const row of byRoot.values()) if (row.issue === "none") row.issue = "unknown";
		}
		matches.push(...byRoot.values());
		if (matches.length > 256) throw new Error("Session association limit reached");
	}
	if (!matches.length) return [];
	// Discard a session if it became private, moved or changed while probing folders.
	const after = new Map((await read()).map((s) => [s.workspace, s]));
	return matches.filter((row) => {
		const now = after.get(row.workspace);
		const then = before.find((s) => s.workspace === row.workspace);
		if (!now || !then || now.name !== then.name || JSON.stringify(now.locations) !== JSON.stringify(then.locations))
			return false;
		row.activity = now.busy === null ? "unknown" : now.busy ? "busy" : "idle";
		return true;
	});
}
