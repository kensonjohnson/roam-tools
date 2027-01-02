import {
	type Ctx,
	invalid,
	type PiRoamPrincipal,
	pathBelow,
	sessionOf,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { associations } from "./associations.ts";
import { type Related, type Removal, SessionWork } from "./contract.ts";
import { listCheckouts, removeCheckout, reviewCheckout } from "./git.ts";
import { type VisibleSession, visibleSessions } from "./sessions.ts";

type Caller = Ctx<PiRoamPrincipal>;
const changed = () => invalid("args", "Related sessions changed or could not be verified. Review cleanup again.");

// Only the confirmed removal path may acquire a worker reference. Never use a page-supplied session ID here.
async function checkWork(sessions: Related[], ctx: Caller) {
	const timeout = 15_000;
	const deadline = performance.now() + timeout;
	const context = withAbortSignal(AbortSignal.timeout(timeout), ctx);
	for (let i = 0; i < sessions.length; i += 4) {
		const results = await Promise.allSettled(
			sessions.slice(i, i + 4).map(async ({ workspace }) => {
				context.abortSignal?.throwIfAborted();
				const probe = await ctx.get(
					SessionWork,
					{ session: sessionOf(workspace) },
					{ readyTimeout: Math.max(1, deadline - performance.now()) },
				);
				try {
					if (!probe.hasWork) throw changed();
					return await probe.hasWork({}, context);
				} finally {
					probe.release();
				}
			}),
		);
		ctx.abortSignal?.throwIfAborted();
		if (context.abortSignal?.aborted || results.some((r) => r.status === "rejected"))
			throw invalid("args", "Could not check session work. Open the related sessions and try again.");
		if (results.some((r) => r.status === "fulfilled" && r.value))
			throw invalid("args", "A session is working or has pending work. Finish it before removing this worktree.");
	}
}

// Git has already removed the checkout. A failed archive must not turn success into a retry of removal.
async function archiveSessions(workspace: WorkspaceId, sessions: VisibleSession[], ctx: Caller) {
	let remaining = sessions.length;
	try {
		const project = await ctx.get(Workspace, { workspace });
		const current = await visibleSessions(workspace, ctx);
		for (const session of sessions) {
			const now = current.find((row) => row.workspace === session.workspace);
			if (
				!project.archiveWorkspace ||
				!now ||
				now.busy ||
				JSON.stringify(now.locations) !== JSON.stringify(session.locations)
			)
				continue;
			try {
				await project.archiveWorkspace({ workspace: session.workspace, archived: true }, ctx);
				remaining--;
			} catch {
				ctx.abortSignal?.throwIfAborted();
			}
		}
	} catch {
		/* Report any unconfirmed archives separately. */
	}
	return remaining;
}

export async function removeWorktree(
	workspace: WorkspaceId,
	{ env, hidden, home }: MachineHost,
	input: Removal,
	check: () => Promise<void>,
	ctx: Caller,
) {
	const { checkout, folder, machine } = input;
	const root = checkout.folder;
	if (
		checkout.main ||
		checkout.locked ||
		checkout.status !== "clean" ||
		!checkout.branch ||
		pathBelow(root, folder) !== undefined ||
		pathBelow(root, home) !== undefined ||
		hidden.some((path) => pathBelow(path, root) !== undefined || pathBelow(root, path) !== undefined)
	)
		throw invalid("args", "Choose a clean, unlocked linked checkout on a branch outside protected folders.");
	const checkouts = await listCheckouts(env, folder, ctx);
	const facts = await reviewCheckout(env, folder, checkout, ctx);
	if (facts.tracked || facts.untracked || facts.ignored)
		throw invalid("args", "The worktree has local files or changes. Review cleanup again.");

	const expected = new Map(input.sessions.map((row) => [row.workspace, row]));
	async function matched() {
		let visible: VisibleSession[] = [];
		async function read() {
			visible = await visibleSessions(workspace, ctx);
			return visible;
		}
		const rows = await associations(env, { machine, checkouts }, read, ctx);
		const related = rows.filter((row) => row.root === root);
		if (
			related.length !== input.sessions.length ||
			related.some((row) => {
				const prior = expected.get(row.workspace);
				return (
					!prior ||
					prior.root !== root ||
					prior.folder !== row.folder ||
					prior.name !== row.name ||
					prior.main !== row.main ||
					row.issue !== "none"
				);
			})
		)
			throw changed();
		if (related.some((row) => row.activity === "busy"))
			throw invalid("args", "A session is still working. Wait for the agent and its subagents to finish.");
		return { related, visible: visible.filter((row) => expected.has(row.workspace)) };
	}
	const { related } = await matched();
	await check();
	await checkWork(related, ctx);
	// A worker start may resume work or change a location. Repeat the checks after it, not just at review.
	const { visible } = await matched();
	await removeCheckout(env, folder, checkout, check, ctx);
	return { notArchived: input.archive && visible.length ? await archiveSessions(workspace, visible, ctx) : 0 };
}
