import assert from "node:assert/strict";
import { realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT,
	type Ctx,
	type KindName,
	type PiRoamPrincipal,
	sessionOf,
	until,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { AgentConversation, type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner,
	ROOT_CONVERSATION,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, LiveState } from "@earendil-works/pi-roam/v1/web";
import { Worktrees } from "../contract.ts";
import { git, repository } from "./repository.ts";

const live = (view: ConversationView) => view.docs["pi.live"] as LiveState | undefined;
const inbox = (view: ConversationView) => view.docs["pi.inbox"]?.items ?? [];

it("reviews a checkout without disturbing running or queued work or starting another worker", async (t) => {
	const context = withAbortSignal(t.signal, BACKGROUND_CONTEXT);
	const server = await testServer(
		{
			plugins: [fileURLToPath(new URL("../", import.meta.url)), TEST_MODEL_PROVIDER],
			// Keep a mistakenly launched worker visible to the assertions even under load.
			idleMs: 120_000,
		},
		context,
	);
	const release = join(server.home, "release");
	try {
		const home = await realpath(server.home);
		const folder = repository(home, "project");
		const topic = join(home, "topic");
		git(folder, "worktree", "add", "--quiet", "-b", "topic", topic);

		const by = await owner(server, context);
		const store = await thingsStore(server.host, context);
		const provider = await testModelProvider(
			server,
			{
				workspace: store.pi,
				by,
				script: [
					// Hold the run until the test releases it. The file is outside both worktrees.
					callAnswer("bash", { command: "until [ -f ../release ]; do sleep 0.05; done" }),
					"First answer",
					"Follow-up answer",
				],
			},
			context,
		);

		const run = (call: (ctx: Ctx<PiRoamPrincipal>) => Promise<void>) =>
			server.host.root(call, context, { principal: by });
		await run(async (ctx) => {
			const make = async (parent: WorkspaceId, kind: KindName, name: string, input: unknown) => {
				const ref = await ctx.get(Workspace, { workspace: parent });
				assert.ok(ref.makeWorkspace);
				return (await ref.makeWorkspace({ kind, name, input }, ctx)).workspace;
			};
			const project = await make(store.pi, Project.name, "Project", { folder, model: null });
			const api = await ctx.get(Worktrees, { workspace: project });
			const listed = await api.list({}, ctx);
			const checkout = listed.checkouts.find(({ folder }) => folder === topic);
			assert.ok(checkout);
			const location = { kind: "folder", location: { machine: listed.machine, folder: topic } };
			const active = await make(project, SessionWorkspace.name, "Active session", {
				location,
				model: { provider, model: ids.model("faux-1"), thinking: "off" },
			});
			const cold = await make(project, SessionWorkspace.name, "Cold session", { location, model: null });
			assert.deepEqual(await server.workers(ctx), {});

			const session = sessionOf(active);
			const agent = await ctx.get(AgentConversation, { session, conversation: ROOT_CONVERSATION });
			const { submit, view } = agent;
			assert.ok(submit && view);
			const send = (text: string) => submit({ parts: [text], requestId: text, whenBusy: "followUp" }, ctx);
			const waitForView = (done: (view: ConversationView) => boolean) =>
				until(view, (value) => value != null && done(value as ConversationView), ctx) as Promise<ConversationView>;

			await send("Start work");
			await waitForView(
				(value) => live(value)?.tools?.some((tool) => tool.name === "bash" && tool.status === "running") === true,
			);
			await send("Keep this queued");
			const before = await waitForView((value) => {
				const items = inbox(value);
				return Array.isArray(items) && items.length === 1;
			});
			assert.match(JSON.stringify(inbox(before)), /Keep this queued/);
			assert.ok(live(before)?.run);

			const { children } = await ctx.get(Workspace, { workspace: project });
			await until(
				children,
				({ rows }) =>
					rows.some(
						({ workspace, presence }) =>
							workspace === active &&
							presence.kind === "present" &&
							(presence.summary as SessionSummary | null)?.run === "busy",
					),
				ctx,
			);
			const workers = await server.workers(ctx);
			assert.deepEqual(Object.keys(workers), [session]);
			assert.equal(workers[session]?.status, "running");

			const review = await api.review({ machine: listed.machine, folder: listed.folder, checkout }, ctx);
			assert.equal(review.sessionsUnavailable, false);
			assert.deepEqual(review.sessions.map(({ workspace }) => workspace).sort(), [active, cold].sort());
			assert.equal(review.sessions.find(({ workspace }) => workspace === active)?.activity, "busy");
			const after = view.value as ConversationView;
			assert.deepEqual(inbox(after), inbox(before));
			assert.deepEqual(live(after), live(before));
			assert.deepEqual(after.entries, before.entries);
			assert.deepEqual(await server.workers(ctx), workers);

			await writeFile(release, "");
			const finished = await waitForView(
				(value) =>
					live(value)?.run === undefined &&
					value.entries.some((entry) =>
						entry.model?.some(
							(message) =>
								message.role === "assistant" &&
								message.content.some((part) => part.type === "text" && part.text === "Follow-up answer"),
						),
					),
			);
			assert.deepEqual(inbox(finished), []);
			assert.deepEqual(await server.workers(ctx), workers);
		});
		assert.deepEqual(server.errors, []);
	} finally {
		await writeFile(release, "").finally(() => server.close(BACKGROUND_CONTEXT));
	}
});
