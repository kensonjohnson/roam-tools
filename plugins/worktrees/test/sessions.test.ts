import assert from "node:assert/strict";
import { mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type KindName,
	type PiRoamPrincipal,
	sessionOf,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner,
	person,
	ROOT_CONVERSATION,
	refused,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { visibleSessions } from "../sessions.ts";

it("reads only live, direct sessions the calling person can open, without starting workers", async () => {
	const server = await testServer({}, context);
	try {
		const store = await thingsStore(server.host, context);
		const admin = await owner(server, context);
		const run = <T>(principal: PiRoamPrincipal, call: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
			server.host.root(call, context, { principal });
		const make = (parent: WorkspaceId, kind: KindName, name: string, input: unknown = {}) =>
			run(admin, async (ctx) => {
				const { makeWorkspace } = await ctx.get(Workspace, { workspace: parent });
				assert.ok(makeWorkspace);
				return (await makeWorkspace({ kind, name, input }, ctx)).workspace;
			});
		const home = await realpath(server.home);
		const mainFolder = join(home, "main");
		const subFolder = join(home, "subagent");
		await Promise.all([mkdir(mainFolder), mkdir(subFolder)]);
		const project = await make(store.pi, Project.name, "Project", { folder: mainFolder, model: null });
		const reader = await person(server, { name: "Reader", in: [project], role: "viewer" }, context);
		const outsider = await person(server, { name: "Outsider" }, context);
		const shared = await make(project, SessionWorkspace.name, "Shared");
		const second = await make(project, SessionWorkspace.name, "Also shared");
		const secret = await make(project, SessionWorkspace.name, "Private", { shared: false });
		const archived = await make(project, SessionWorkspace.name, "Archived");
		const nested = await make(project, Project.name, "Nested", { folder: mainFolder, model: null });
		await make(nested, SessionWorkspace.name, "Nested session");
		await run(admin, async (ctx) => {
			const { archiveWorkspace } = await ctx.get(Workspace, { workspace: project });
			assert.ok(archiveWorkspace);
			await archiveWorkspace({ workspace: archived, archived: true }, ctx);
		});

		const list = (principal: PiRoamPrincipal) => run(principal, (ctx) => visibleSessions(project, ctx));
		const viewerRows = await list(reader);
		assert.deepEqual(viewerRows.map(({ workspace }) => workspace).sort(), [shared, second].sort());
		assert.deepEqual((await list(admin)).map(({ workspace }) => workspace).sort(), [shared, second, secret].sort());
		await assert.rejects(list(outsider));
		await refused(list({ kind: "worker", session: sessionOf(shared) }), "forbidden");
		const row = viewerRows.find(({ workspace }) => workspace === shared);
		assert.equal(row?.name, "Shared");
		assert.equal(row?.busy, null);
		assert.equal(row.locations.length, 1);
		const machine = row.locations[0]?.machine;
		assert.ok(machine);
		assert.deepEqual(row.locations, [{ machine, folder: mainFolder, main: true }]);

		const fixed = (await store.placesIn(shared, context)).find(({ kind }) => kind === AgentKind.name);
		assert.ok(fixed);
		const thing = idOf(AgentKind, fixed);
		assert.ok(thing);
		const subagent = ids.conversation("2");
		await run({ kind: "worker", session: sessionOf(shared) }, async (ctx) => {
			const { addAgent } = await ctx.get(AgentKind.contract, { workspace: shared, thing });
			assert.ok(addAgent);
			await addAgent({ conversation: subagent, name: "Child", location: { machine, folder: subFolder } }, ctx);
			await addAgent({ conversation: ids.conversation("3"), name: "Inherited" }, ctx);
		});
		await store.setFacts(
			{
				row: shared,
				kind: SessionWorkspace.name,
				touchedAt: ids.epochMs(1),
				attention: "working",
				summary: { busy: 1, run: "idle", answeredAt: 0, main: ROOT_CONVERSATION },
			},
			context,
		);
		const updated = async () => (await list(reader)).find(({ workspace }) => workspace === shared);
		assert.deepEqual(await updated(), {
			workspace: shared,
			name: "Shared",
			busy: true,
			locations: [
				{ machine, folder: mainFolder, main: true },
				{ machine, folder: subFolder, main: false },
			],
		});
		await run(admin, async (ctx) => {
			const { archiveAgent, moveLocation } = await ctx.get(AgentKind.contract, { workspace: shared, thing });
			assert.ok(archiveAgent && moveLocation);
			await archiveAgent({ conversation: subagent, archived: true }, ctx);
			await moveLocation({ conversation: ROOT_CONVERSATION, location: { machine, folder: subFolder } }, ctx);
		});
		assert.deepEqual((await updated())?.locations, [{ machine, folder: subFolder, main: true }]);

		// Revoke access after the caller was admitted to the agent thing but before the scan returns.
		let revoked = false;
		const raced = await run(reader, async (ctx) => {
			const get: typeof ctx.get = async (contract, params, options) => {
				const ref = await ctx.get(contract, params, options);
				if (
					!revoked &&
					contract.name === AgentKind.contract.name &&
					"workspace" in params &&
					params.workspace === shared
				) {
					await run(admin, async (adminCtx) => {
						const { setPrivate } = await adminCtx.get(Workspace, { workspace: shared });
						assert.ok(setPrivate);
						await setPrivate({ private: true }, adminCtx);
					});
					revoked = true;
				}
				return ref;
			};
			const intercepted = new Proxy(ctx, {
				get(target, key) {
					if (key === "get") return get;
					const value = Reflect.get(target, key);
					return typeof value === "function" ? value.bind(target) : value;
				},
			});
			return visibleSessions(project, intercepted);
		});
		assert.ok(revoked);
		assert.deepEqual(
			raced.map(({ workspace }) => workspace),
			[second],
		);
		assert.equal(await updated(), undefined);
		assert.deepEqual(await server.workers(context), {});
	} finally {
		await server.close(context);
	}
});
