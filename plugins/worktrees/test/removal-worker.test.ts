import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT,
	type Ctx,
	type KindName,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	sessionOf,
	until,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import {
	AgentConversation,
	SessionControl,
	type SessionSummary,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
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
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { type Review, SessionWork, Worktrees } from "../contract.ts";
import { worktrees } from "../plugin.ts";
import { removeWorktree } from "../removal.ts";
import { git, repository } from "./repository.ts";

async function fixture(t: TestContext, idleMs: number) {
	const context = withAbortSignal(t.signal, BACKGROUND_CONTEXT);
	const server = await testServer(
		{ plugins: [fileURLToPath(new URL("../", import.meta.url)), TEST_MODEL_PROVIDER], idleMs },
		context,
	);
	const release = () => writeFile(join(server.home, "release"), "");
	t.after(() => release().finally(() => server.close(BACKGROUND_CONTEXT)));

	const home = await realpath(server.home);
	const folder = repository(home, "project");
	const topic = join(home, "topic");
	git(folder, "worktree", "add", "--quiet", "-b", "topic", topic);
	const by = await owner(server, context);
	const store = await thingsStore(server.host, context);
	const run = <T>(call: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
		server.host.root(call, context, { principal: by });
	const make = (workspace: WorkspaceId, kind: KindName, name: string, input: unknown) =>
		run(async (ctx) => {
			const ref = await ctx.get(Workspace, { workspace });
			assert.ok(ref.makeWorkspace);
			return (await ref.makeWorkspace({ kind, name, input }, ctx)).workspace;
		});
	const project = await make(store.pi, Project.name, "Project", { folder, model: null });
	const rpc = <T>(call: (api: Reference<typeof Worktrees>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
		run(async (ctx) => call(await ctx.get(Worktrees, { workspace: project }), ctx));
	const list = () => rpc((api, ctx) => api.list({}, ctx));
	const { machine, checkouts } = await list();
	const checkout = checkouts.find((row) => row.folder === topic);
	assert.ok(checkout);
	const selection = { machine, folder, checkout };
	const model = async (name: string, script: string[]) => ({
		provider: await testModelProvider(server, { workspace: store.pi, by, name, script }, context),
		model: ids.model("faux-1"),
		thinking: "off" as const,
	});
	const session = async (name: string, choice: Awaited<ReturnType<typeof model>> | null, cwd = topic) =>
		sessionOf(
			await make(project, SessionWorkspace.name, name, {
				location: { kind: "folder", location: { machine, folder: cwd } },
				model: choice,
			}),
		);
	const conversation = <T>(
		session: SessionId,
		call: (agent: Reference<typeof AgentConversation>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
	) => run(async (ctx) => call(await ctx.get(AgentConversation, { session, conversation: ROOT_CONVERSATION }), ctx));
	const send = (id: SessionId) =>
		conversation(id, (agent, ctx) =>
			agent.submit!({ parts: ["Start work"], requestId: "start", whenBusy: "followUp" }, ctx),
		);
	const waitForSummary = (id: SessionId, done: (summary: SessionSummary) => boolean) =>
		run(async (ctx) => {
			const { children } = await ctx.get(Workspace, { workspace: project });
			await until(
				children,
				({ rows }) =>
					rows.some(({ workspace, presence }) => {
						const summary = presence.kind === "present" ? (presence.summary as SessionSummary | null) : null;
						return workspace === id && summary != null && done(summary);
					}),
				ctx,
			);
		});
	// The gate lives next to both checkouts and never makes either one dirty.
	const wait = callAnswer("bash", { command: "until [ -f ../release ]; do sleep 0.05; done" });
	const review = () => rpc((api, ctx) => api.review(selection, ctx));
	const remove = ({ sessions }: Review) =>
		rpc((api, ctx) => api.remove({ ...selection, sessions, archive: false }, ctx));
	return {
		context,
		server,
		project,
		run,
		selection,
		folder,
		topic,
		machine,
		release,
		list,
		model,
		session,
		send,
		conversation,
		waitForSummary,
		wait,
		review,
		remove,
	};
}

it(
	"refuses removal while main work runs and after its queued follow-up outlives the worker",
	{ timeout: 60_000 },
	async (t) => {
		const f = await fixture(t, 850);
		const main = await f.session("Main", await f.model("Main", [f.wait, "Done"]));
		await f.send(main);
		await f.waitForSummary(main, (s) => s.run === "busy");
		const active = await f.review();
		assert.equal(active.sessions.find((s) => s.workspace === main)?.activity, "busy");
		await assert.rejects(f.remove(active), { code: "invalid", reason: "args", message: /working/i });
		assert.equal(await realpath(f.topic), f.topic);

		// Stop withdraws a person's queued input, but leaves a plugin-authored one pending.
		await f.server.host.root(
			async (ctx) =>
				(await ctx.get(SessionControl, { session: main })).send(
					{
						author: { kind: "plugin", plugin: worktrees.name, name: "Test sender" },
						text: "Keep this queued",
						requestId: "queued",
						whenBusy: "followUp",
					},
					ctx,
				),
			f.context,
		);
		await f.conversation(main, async (agent, ctx) => {
			assert.ok(agent.abort && agent.view);
			await until(
				agent.view,
				(value) =>
					JSON.stringify((value as ConversationView | null)?.docs["pi.inbox"]?.items ?? []).includes(
						"Keep this queued",
					),
				ctx,
			);
			await agent.abort(ctx);
		});
		await f.waitForSummary(main, (s) => s.run === "stopped" && s.busy === 0);
		while ((await f.server.workers(f.context))[main]) await delay(50, undefined, { signal: t.signal });
		const stopped = await f.review();
		assert.equal(stopped.sessionsUnavailable, false);
		assert.equal(stopped.sessions.find((s) => s.workspace === main)?.activity, "idle");
		assert.deepEqual(await f.server.workers(f.context), {});
		await assert.rejects(f.remove(stopped), { code: "invalid", reason: "args", message: /pending/i });
		assert.equal(await realpath(f.topic), f.topic);
		assert.deepEqual(f.server.errors, []);
	},
);

it(
	"blocks a subagent-only checkout until idle and never starts an unrelated cold worker",
	{ timeout: 60_000 },
	async (t) => {
		// Keep an accidentally started cold worker visible through the final assertion.
		const f = await fixture(t, 120_000);
		const child = await f.model("Child", [f.wait, "Child done"]);
		const spawn = {
			name: "helper",
			task: "Work in the linked checkout",
			model: child,
			location: { machine: f.machine, folder: f.topic },
		};
		const call = callAnswer("codemode", {
			code: `return await tools.pi__subagents__tools__spawn(${JSON.stringify(spawn)})`,
		});
		const main = await f.session(
			"Parent session",
			await f.model("Parent", [call, "Main done", "Report received"]),
			f.folder,
		);
		const cold = await f.session("Unrelated cold session", null, f.folder);
		assert.deepEqual(await f.server.workers(f.context), {});

		await f.send(main);
		await f.waitForSummary(main, (s) => s.run === "idle" && s.busy > 0);
		const active = await f.review();
		assert.equal(active.sessionsUnavailable, false);
		assert.deepEqual(
			active.sessions.map(({ workspace, main, activity }) => ({ workspace, main, activity })),
			[{ workspace: main, main: false, activity: "busy" }],
		);
		await assert.rejects(f.remove(active), { code: "invalid", reason: "args", message: /working/i });
		assert.equal(await realpath(f.topic), f.topic);

		await f.release();
		await f.waitForSummary(main, (s) => s.run === "idle" && s.busy === 0);
		const idle = await f.review();
		assert.equal(idle.sessions.find((s) => s.workspace === main)?.activity, "idle");
		const answer = () =>
			f.server.host.root(
				async (ctx) => (await ctx.get(SessionControl, { session: main })).answer({ entries: 20 }, ctx),
				f.context,
			);
		const before = await answer();
		assert.ok(before.answers.some(({ text }) => text === "Main done"));
		assert.deepEqual(await f.remove(idle), { notArchived: 0 });
		await assert.rejects(realpath(f.topic), { code: "ENOENT" });
		git(f.folder, "show-ref", "--verify", "refs/heads/topic");
		assert.ok((await f.list()).sessions.some((s) => s.workspace === main && s.main));
		assert.deepEqual(await answer(), before);
		assert.equal((await f.server.workers(f.context))[cold], undefined);
		assert.deepEqual(f.server.errors, []);
	},
);

it("refuses unknown work before Git and reports loss of archive access after Git", async (t) => {
	const f = await fixture(t, 120_000);
	const session = await f.session("Topic", null);
	const { sessions } = await f.review();
	assert.equal(sessions.length, 1);
	const keep = await f.server.host.registry(MachineConnections, f.context);
	const machine = await f.server.host.root(
		async (ctx) => reachMachine(await ctx.get(Things, {}), keep.value, f.project, f.machine, ctx),
		f.context,
	);
	assert.ok(machine);
	const remove = (failProbe: boolean) =>
		f.run(async (ctx) => {
			const get: typeof ctx.get = async (contract, params, options) => {
				if (failProbe && contract.name === SessionWork.name) throw new Error("offline");
				if (!existsSync(f.topic) && contract.name === Workspace.name) throw new Error("lost access");
				return ctx.get(contract, params, options);
			};
			const caller = new Proxy(ctx, {
				get(target, key) {
					if (key === "get") return get;
					const value = Reflect.get(target, key);
					return typeof value === "function" ? value.bind(target) : value;
				},
			});
			return removeWorktree(f.project, machine, { ...f.selection, sessions, archive: true }, async () => {}, caller);
		});
	await assert.rejects(remove(true), /could not check session work/i);
	assert.equal(await realpath(f.topic), f.topic);
	assert.deepEqual(await f.server.workers(f.context), {});
	assert.deepEqual(await remove(false), { notArchived: 1 });
	await assert.rejects(realpath(f.topic), { code: "ENOENT" });
	assert.ok((await f.list()).sessions.some((row) => row.workspace === session && row.issue === "missing"));
});
