import { appendedPath, type Context, invalid, parentPath, pathBelow } from "@earendil-works/pi-roam/v1";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import type { Creation, Listing } from "./contract.ts";
import { destination } from "./destination.ts";

type Machine = Pick<MachineHost, "env" | "home" | "hidden">;

export async function checkoutHome({ env, home }: Machine, ctx: Context) {
	const result = await env.canonicalPath(home, ctx);
	if (!result.ok) throw invalid("args", "Cannot resolve the project machine’s home directory.");
	return result.value;
}

export async function reserve(
	{ env, hidden, home }: Machine,
	input: Creation,
	checkouts: Listing["checkouts"],
	ctx: Context,
) {
	const canonical = await checkoutHome({ env, hidden, home }, ctx);
	const target = destination(canonical, input.repository, input.root, input.branch);
	if (!target || target !== input.destination) throw invalid("args", "Invalid or changed worktree destination.");
	const parts = pathBelow(canonical, target);
	if (
		!parts?.length ||
		hidden.some((path) => pathBelow(path, target) !== undefined) ||
		checkouts.some((row) => pathBelow(row.folder, target) !== undefined)
	)
		throw invalid("args", "Choose a root outside the repository, its worktrees and Roam data.");
	const namespace = parentPath(target);
	// An existing repository folder is reusable only when Git can vouch for a checkout
	// directly inside it. Two unrelated repositories may have the same basename.
	const owned = checkouts.some(
		(row) => !row.main && row.status !== "unavailable" && parentPath(row.folder) === namespace,
	);
	let path = canonical;
	for (const part of parts) {
		const child = appendedPath(path, part);
		if (!child) throw invalid("args", "Invalid worktree path.");
		const info = await env.fileInfo(child, ctx);
		if (info.ok) {
			if (child === target) throw invalid("args", "The destination already exists. Choose another branch or root.");
			if (child === namespace && !owned)
				throw invalid(
					"args",
					"This repository folder already exists and cannot be matched to this project. Choose another root.",
				);
			if (info.value.kind !== "directory") throw invalid("args", "Worktree paths cannot contain links or files.");
		} else if (info.error.code !== "not_found" || !(await env.createDir(child, { recursive: false }, ctx)).ok)
			throw invalid("args", "Cannot reserve the worktree directory. Check permissions and refresh.");
		const resolved = await env.canonicalPath(child, ctx);
		if (!resolved.ok || resolved.value !== child)
			throw invalid("args", "The worktree path changed or contains a link.");
		path = child;
	}
	return path;
}
