import {
	type Contract,
	type Ctx,
	checkValue,
	compareText,
	forbidden,
	idOf,
	invalid,
	isChordError,
	type ParamsOf,
	type PiRoamPrincipal,
	type Reference,
	ThingsList,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { AgentKind, type LocationOrNull, SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";

export type VisibleSession = {
	workspace: WorkspaceId;
	name: string;
	busy: boolean | null;
	locations: { machine: MachineId; folder: string; main: boolean }[];
};

const MAX_CHILDREN = 1_000;
const MAX_SESSIONS = 128;
const MAX_CHOICES = 256;
const MAX_LOCATIONS = 512;
const READ_TIMEOUT_MS = 3_000;
const BATCH = 8;

const unavailable = () => invalid("args", "Project sessions are unavailable. Refresh worktrees.");
const ownAgent = (row: { kind: typeof AgentKind.name; from: WorkspaceId | null; hidden: boolean; ticks: string[] }) =>
	row.kind === AgentKind.name && row.from === null && !row.hidden && row.ticks.includes("read");
const accessEnded = (error: unknown) =>
	isChordError(error, "forbidden") || isChordError(error, "gone") || isChordError(error, "released");

function effectiveLocations(agent: Reference<typeof AgentKind.contract>): VisibleSession["locations"] | undefined {
	const main = agent.main.value;
	if (main === null) return;
	const choices = agent.settings.value;
	const subagents = agent.subagents.value;
	if (choices.moreAfter || subagents.moreAfter || choices.rows.length + subagents.rows.length > MAX_CHOICES)
		throw unavailable();

	// Use choices, not the worker's last reported location. An absent choice inherits; null means nowhere.
	const chosen = new Map(choices.rows.map(({ conversation, location }) => [conversation, location]));
	const mainChoice = chosen.get(main);
	const mainLocation = mainChoice === undefined ? agent.location.value : mainChoice;
	const locations: VisibleSession["locations"] = [];
	const seen = new Map<MachineId, Set<string>>();
	function add(location: LocationOrNull, main: boolean) {
		if (location === null) return;
		const { machine, folder } = location;
		const folders = seen.get(machine) ?? new Set<string>();
		if (folders.has(folder)) return;
		folders.add(folder);
		seen.set(machine, folders);
		locations.push({ machine, folder, main });
	}
	add(mainLocation, true);
	for (const { conversation } of subagents.rows) {
		const choice = chosen.get(conversation);
		add(choice === undefined ? mainLocation : choice, false);
	}
	// Roam orders subagents by activity. Keep a stable order for the RPC's location recheck.
	return locations.sort(
		(a, b) => Number(b.main) - Number(a.main) || compareText(a.machine, b.machine) || compareText(a.folder, b.folder),
	);
}

/** Live direct children, and only the agent state the calling person may read. No worker holds. */
export async function visibleSessions(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>): Promise<VisibleSession[]> {
	if (ctx.principal?.kind !== "person") throw forbidden("A person must request project sessions.");
	const deadline = performance.now() + READ_TIMEOUT_MS;
	const { context, cancel } = withCancel(withAbortSignal(AbortSignal.timeout(READ_TIMEOUT_MS), ctx));
	const held: { release(): void }[] = [];

	async function get<C extends Contract>(contract: C, params: ParamsOf<C>) {
		context.abortSignal?.throwIfAborted();
		const ref = await ctx.get(contract, params, { readyTimeout: Math.max(1, deadline - performance.now()) });
		if (context.abortSignal?.aborted) {
			ref.release();
			context.abortSignal.throwIfAborted();
		}
		held.push(ref);
		return ref;
	}

	async function holdAgent(session: WorkspaceId) {
		try {
			const things = await get(ThingsList, { workspace: session, kind: AgentKind.name, from: "here" });
			await things.list.watch(context);
			const { rows, moreAfter } = things.list.value;
			if (moreAfter) throw unavailable();
			const [row] = rows;
			if (things.state.value.kind !== "live" || rows.length !== 1 || !row || !ownAgent(row)) return;
			const thing = idOf(AgentKind, row);
			if (thing === undefined) return;
			const agent = await get(AgentKind.contract, { workspace: session, thing });
			if (agent.state.value.kind !== "live" || !agent.granted.has("read")) return;
			await Promise.all([agent.settings.watch(context), agent.subagents.watch(context)]);
			return { things, thing, agent };
		} catch (error) {
			if (!accessEnded(error)) throw error;
		}
	}

	try {
		const project = await get(Workspace, { workspace });
		await project.children.watch(context);
		const children = () => {
			const info = project.info.value;
			const { rows, moreAfter } = project.children.value;
			if (project.state.value.kind !== "live" || !info.present || info.kind !== Project.name) throw unavailable();
			if (moreAfter || rows.length > MAX_CHILDREN) throw unavailable();
			const visible = rows.filter((row) => row.kind === SessionWorkspace.name && row.presence.kind === "present");
			if (visible.length > MAX_SESSIONS) throw unavailable();
			return visible;
		};

		const rows = children();
		const agents = new Map<WorkspaceId, NonNullable<Awaited<ReturnType<typeof holdAgent>>>>();
		for (let i = 0; i < rows.length; i += BATCH) {
			await Promise.all(
				rows.slice(i, i + BATCH).map(async ({ workspace }) => {
					const agent = await holdAgent(workspace);
					if (agent) agents.set(workspace, agent);
				}),
			);
		}

		// Read the held live rows again synchronously before returning. A move, archive or revocation
		// during a hold must not let an earlier name or location survive.
		context.abortSignal?.throwIfAborted();
		const sessions: VisibleSession[] = [];
		let totalLocations = 0;
		for (const { workspace, name, presence } of children()) {
			const handles = agents.get(workspace);
			if (!handles || presence.kind !== "present") continue;
			const { things, thing, agent } = handles;
			if (agent.state.value.kind !== "live" || !agent.granted.has("read") || things.state.value.kind !== "live")
				continue;
			const listed = things.list.value;
			if (listed.moreAfter || listed.rows.length !== 1) continue;
			const [current] = listed.rows;
			if (!current || current.thing !== thing || !ownAgent(current)) continue;

			const locations = effectiveLocations(agent);
			if (!locations) continue;
			totalLocations += locations.length;
			if (totalLocations > MAX_LOCATIONS) throw unavailable();
			const summary = presence.summary;
			const busy =
				summary !== null && checkValue(SessionSummary.schema, summary) === undefined
					? (summary as SessionSummary).busy > 0 || (summary as SessionSummary).run === "busy"
					: null;
			sessions.push({ workspace, name, busy, locations });
		}
		return sessions;
	} catch {
		ctx.abortSignal?.throwIfAborted();
		throw unavailable();
	} finally {
		cancel();
		for (const ref of held) ref.release();
	}
}
