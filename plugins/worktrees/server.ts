import {
	allow,
	type Context,
	type Ctx,
	callerKeyOf,
	constant,
	defineFacet,
	deny,
	idOf,
	invalid,
	mayMake,
	type PiRoamPrincipal,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	callerOfPrincipal,
	type ExecutionEnv,
	givesTo,
	Things,
	WorkspaceKindOf,
	workspaceServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	machineAnswer,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { SessionDefaultsKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { associations } from "./associations.ts";
import { type Listing, SessionInWorktree, Worktrees } from "./contract.ts";
import { addCheckout, branchOptions, listCheckouts, reviewCheckout, verifyCheckout } from "./git.ts";
import { removeWorktree } from "./removal.ts";
import { checkoutHome, reserve } from "./reserve.ts";

import { visibleSessions } from "./sessions.ts";

const denied = deny("Worktrees requires permission to create sessions in this project.");
const stale = () => invalid("args", "Project or checkout changed. Refresh worktrees.");

export default defineFacet((host) => {
	// MakeElsewhere handles the page. Reject direct requests before the workspace commit.
	workspaceServer(host, SessionInWorktree, {
		making: async () => {
			throw invalid("args", "Use Session in worktree from New on a project.");
		},
	});
	host.serve(
		Worktrees,
		({ workspace }, principal, { defaults }, self) => {
			const settings = self.get(SessionDefaultsKind.contract, { workspace, thing: defaults }).defaults;
			const caller = callerOfPrincipal(principal);
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);

			// Never use a folder or machine supplied by the page to run Git.
			async function project(ctx: Context, expected?: Pick<Listing, "machine" | "folder">) {
				const choice = settings?.value.location;
				if (choice?.kind !== "folder") throw invalid("args", "Choose a project folder first.");
				const { machine, folder } = choice.location;
				if (expected && (expected.machine !== machine || expected.folder !== folder)) throw stale();
				async function check() {
					const access = await things.answerOf(
						{ workspace, thing: workspace, callerKey: callerKeyOf(caller) },
						ctx,
					);
					if (!access?.makes || !mayMake(access.makes, SessionWorkspace)) throw stale();
					const current = settings?.value.location;
					if (
						current?.kind !== "folder" ||
						current.location.machine !== machine ||
						current.location.folder !== folder
					)
						throw stale();
					checkMachine(machine, caller, await machineAnswer(things, workspace, machine, caller, ctx));
				}
				await check();
				const host = await reachMachine(things, keep.value, workspace, machine, ctx);
				if (!host) throw invalid("args", "The project machine is unavailable.");
				return { machine, folder, host, check };
			}
			async function usage(
				env: ExecutionEnv,
				machine: Listing["machine"],
				checkouts: Listing["checkouts"],
				ctx: Ctx<PiRoamPrincipal>,
			) {
				try {
					const sessions = await associations(
						env,
						{ machine, checkouts },
						() => visibleSessions(workspace, ctx),
						ctx,
					);
					return { sessions, sessionsUnavailable: false };
				} catch {
					ctx.abortSignal?.throwIfAborted();
					return { sessions: [], sessionsUnavailable: true };
				}
			}
			return {
				list: async (_args, ctx) => {
					const { machine, folder, host, check } = await project(ctx);
					const checkouts = await listCheckouts(host.env, folder, ctx);
					const snapshot = await usage(host.env, machine, checkouts, ctx);
					await check();
					return { machine, folder, checkouts, ...snapshot };
				},
				review: async (selection, ctx) => {
					const { machine, folder, host, check } = await project(ctx, selection);
					const checkouts = await listCheckouts(host.env, folder, ctx);
					const facts = await reviewCheckout(host.env, folder, selection.checkout, ctx);
					const snapshot = await usage(host.env, machine, checkouts, ctx);
					await check();
					return {
						...facts,
						sessions: snapshot.sessions.filter((s) => s.root === selection.checkout.folder),
						sessionsUnavailable: snapshot.sessionsUnavailable,
					};
				},
				options: async (selection, ctx) => {
					const { folder, host, check } = await project(ctx, selection);
					const choices = await branchOptions(host.env, folder, ctx);
					const home = await checkoutHome(host, ctx);
					await check();
					return { ...choices, home };
				},
				create: async (input, ctx) => {
					const { folder, host, check } = await project(ctx, input);
					const rows = await listCheckouts(host.env, folder, ctx);
					const result = await addCheckout(
						host.env,
						folder,
						input,
						async () => {
							await check();
							const target = await reserve(host, input, rows, ctx);
							await check();
							return target;
						},
						ctx,
					);
					await check();
					return result;
				},
				remove: async (input, ctx) => {
					const { host, check } = await project(ctx, input);
					return removeWorktree(workspace, host, input, check, ctx);
				},
				verify: async (selection, ctx) => {
					const { machine, folder, host, check } = await project(ctx, selection);
					const selected = await verifyCheckout(host.env, folder, selection.checkout, ctx);
					await check();
					return { machine, folder: selected };
				},
			};
		},
		{
			untraced: true,
			admit: ({ workspace }, principal, self) => {
				if (principal.kind !== "person") return constant(denied);
				const kind = self.get(WorkspaceKindOf, { workspace }).kind;
				return self.derive([kind, givesTo(self, workspace, callerOfPrincipal(principal))], ([actual, given]) => {
					const place = Object.hasOwn(given, workspace) ? given[workspace] : undefined;
					if (actual !== Project.name || !place?.makes || !mayMake(place.makes, SessionWorkspace)) return denied;
					// A project owns exactly one fixed defaults thing. Never fall back to an ancestor.
					const rows = Object.entries(given).filter(
						([, a]) => a.kind === SessionDefaultsKind.name && a.depth === 0 && a.ticks.includes("read"),
					);
					if (rows.length !== 1) return denied;
					const [thing, answer] = rows[0]!;
					const defaults = idOf(SessionDefaultsKind, { ...answer, thing: thing as ThingId });
					return defaults ? allow({ defaults }) : denied;
				});
			},
		},
	);
});
