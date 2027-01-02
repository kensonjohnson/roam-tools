import assert from "node:assert/strict";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type KindName,
	type PiRoamPrincipal,
	type Reference,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { AgentKind, SessionDefaultsKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, person, refused, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { SessionInWorktree, Worktrees } from "../contract.ts";
import { git, repository } from "./repository.ts";

it("verifies and creates worktrees without changing project session defaults", async () => {
	const server = await testServer({ plugins: [fileURLToPath(new URL("../", import.meta.url))] }, context);
	try {
		const home = await realpath(server.home);
		const folder = repository(home, "project");
		const sibling = join(home, "topic checkout");
		git(folder, "worktree", "add", "--quiet", "-b", "topic", sibling);
		const otherFolder = repository(home, "other-project");
		const admin = await owner(server, context);
		const store = await thingsStore(server.host, context);
		const run = <T>(principal: PiRoamPrincipal, call: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
			server.host.root(call, context, { principal });
		const make = (parent: WorkspaceId, kind: KindName, name: string, input: unknown) =>
			run(admin, async (ctx) => {
				const target = await ctx.get(Workspace, { workspace: parent });
				assert.ok(target.makeWorkspace);
				return (await target.makeWorkspace({ kind, name, input }, ctx)).workspace;
			});
		const project = await make(store.pi, Project.name, "Main project", { folder, model: null });
		const otherProject = await make(store.pi, Project.name, "Other project", { folder: otherFolder, model: null });
		const existing = await make(project, SessionWorkspace.name, "Default session", {});
		const editor = await person(server, { name: "Editor", in: [project], role: "editor" }, context);
		const viewer = await person(server, { name: "Viewer", in: [project], role: "viewer" }, context);

		const thingIn = async (workspace: WorkspaceId, kind: KindName) => {
			const row = (await store.placesIn(workspace, context)).find((row) => row.kind === kind);
			assert.ok(row, `Missing ${kind} in ${workspace}`);
			return row.thing;
		};
		const rpc = <T>(
			principal: PiRoamPrincipal,
			call: (api: Reference<typeof Worktrees>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
			workspace = project,
		) => run(principal, async (ctx) => call(await ctx.get(Worktrees, { workspace }), ctx));
		const list = (principal: PiRoamPrincipal, workspace = project) =>
			rpc(principal, (api, ctx) => api.list({}, ctx), workspace);
		const defaultsThing = await thingIn(project, SessionDefaultsKind.name);
		const defaults = () =>
			run(admin, async (ctx) => {
				const ref = await ctx.get(SessionDefaultsKind.contract, { workspace: project, thing: defaultsThing });
				assert.ok(ref.defaults);
				return ref.defaults.value;
			});
		const locationOf = async (workspace: WorkspaceId) => {
			const thing = await thingIn(workspace, AgentKind.name);
			return run(admin, async (ctx) => (await ctx.get(AgentKind.contract, { workspace, thing })).location.value);
		};
		// The New sheet's routing kind must never leave a workspace, even on a direct make.
		for (const parent of [store.pi, project]) {
			const children = await store.children(parent, context);
			await refused(make(parent, SessionInWorktree.name, "Shortcut", {}), "invalid");
			assert.deepEqual(await store.children(parent, context), children);
		}
		await assert.rejects(list(admin, store.pi));
		const before = await defaults();
		assert.equal(before.location?.kind, "folder");

		const listed = await list(admin);
		const original = { machine: listed.machine, folder };
		assert.equal(listed.folder, folder);
		assert.deepEqual(before.location, { kind: "folder", location: original });
		assert.deepEqual(await locationOf(existing), original);
		assert.deepEqual(listed.checkouts.map(({ folder }) => folder).sort(), [folder, sibling]);
		const checkout = listed.checkouts.find((entry) => entry.folder === sibling);
		assert.ok(checkout);
		const source = { machine: listed.machine, folder: listed.folder };
		const verify = (principal: PiRoamPrincipal, workspace = project) =>
			rpc(principal, (api, ctx) => api.verify({ ...source, checkout }, ctx), workspace);
		const selected = await verify(admin);
		assert.deepEqual(selected, { machine: listed.machine, folder: sibling });

		await assert.rejects(list(viewer));
		await assert.rejects(verify(viewer));
		await assert.rejects(list(admin, existing));
		await assert.rejects(verify(admin, existing));
		assert.equal((await list(admin, otherProject)).folder, otherFolder);
		await assert.rejects(verify(admin, otherProject));

		assert.deepEqual(await list(editor), listed);
		assert.deepEqual(await verify(editor), selected);
		const session = await make(project, SessionWorkspace.name, "Topic session", {
			location: { kind: "folder", location: selected },
		});
		const sessionRow = await store.workspace(session, context);
		assert.equal(sessionRow?.kind, SessionWorkspace.name);
		assert.equal(sessionRow?.parent, project);
		assert.deepEqual(await locationOf(session), selected);
		const another = await make(project, SessionWorkspace.name, "Second topic", {
			location: { kind: "folder", location: selected },
		});
		const topicSessions = async () =>
			(await list(admin)).sessions
				.filter((s) => s.root === sibling)
				.map((s) => s.workspace)
				.sort();
		assert.deepEqual(await topicSessions(), [session, another].sort());
		const agentId = await thingIn(another, AgentKind.name);
		const move = async (location: typeof selected) =>
			run(admin, async (ctx) => {
				const agent = await ctx.get(AgentKind.contract, { workspace: another, thing: agentId });
				assert.ok(agent.main.value);
				return agent.moveLocation!({ conversation: agent.main.value, location }, ctx);
			});
		await move(original);
		assert.deepEqual(await topicSessions(), [session]);
		await move(selected);
		assert.deepEqual(await topicSessions(), [session, another].sort());
		await run(admin, async (ctx) =>
			(await ctx.get(Workspace, { workspace: project })).archiveWorkspace!(
				{ workspace: another, archived: true },
				ctx,
			),
		);
		assert.deepEqual(await topicSessions(), [session]);
		await run(admin, async (ctx) =>
			(await ctx.get(Workspace, { workspace: project })).removeWorkspace!({ workspace: another }, ctx),
		);
		assert.equal(await realpath(sibling), sibling);
		assert.deepEqual(await verify(admin), selected);

		const hidden = await make(project, SessionWorkspace.name, "Private topic", {
			shared: false,
			location: { kind: "folder", location: selected },
		});
		const ignored = join(sibling, "saved-local-data");
		await mkdir(join(folder, ".git", "info"), { recursive: true });
		await writeFile(join(folder, ".git", "info", "exclude"), "saved-local-data\n");
		await writeFile(ignored, "keep");
		const review = (principal: PiRoamPrincipal) =>
			rpc(principal, (api, ctx) => api.review({ ...source, checkout }, ctx));
		await refused(review(viewer));
		const facts = await review(editor);
		assert.equal(facts.ignored, true);
		assert.equal(facts.untracked, false);
		assert.equal(facts.tracked, false);
		assert.deepEqual(
			facts.sessions.map((s) => s.workspace),
			[session],
		);
		assert.ok(!JSON.stringify(facts).includes("Private topic"));
		assert.ok(!JSON.stringify(facts).includes("saved-local-data"));
		assert.deepEqual((await review(admin)).sessions.map((s) => s.workspace).sort(), [session, hidden].sort());
		assert.equal(await readFile(ignored, "utf8"), "keep");
		assert.deepEqual(await locationOf(hidden), selected);
		assert.deepEqual(await server.workers(context), {});
		const options = (principal: PiRoamPrincipal, location = source) =>
			rpc(principal, (api, ctx) => api.options(location, ctx));
		const offered = await options(admin);
		assert.equal(offered.home, home);
		assert.deepEqual(await options(editor), offered);
		const base = offered.bases.find(({ ref }) => ref === "refs/heads/main");
		assert.ok(base);
		assert.equal(base.head, listed.checkouts.find(({ main }) => main)?.head);

		const branch = "feature/search";
		const destinationRoot = join(home, "Developer", "worktrees", "project");
		const destination = join(destinationRoot, "feature-search");
		const creation = {
			...source,
			repository: offered.repository,
			branch,
			base,
			root: "~/Developer/worktrees",
			destination,
		};
		const create = (principal: PiRoamPrincipal, input = creation) =>
			rpc(principal, (api, ctx) => api.create(input, ctx));
		await refused(options(viewer));
		await refused(create(viewer));
		for (const wrong of [
			{ ...source, machine: ids.thing("missing-machine", Machine) },
			{ ...source, folder: otherFolder },
		]) {
			await refused(options(admin, wrong), "invalid");
			await refused(create(admin, { ...creation, ...wrong }), "invalid");
		}
		const forged = join(home, "forged destination");
		await refused(create(admin, { ...creation, destination: forged }), "invalid");
		await assert.rejects(realpath(forged), { code: "ENOENT" });

		const created = await create(editor);
		assert.equal(created.folder, destination);
		assert.equal(created.branch, branch);
		assert.equal(created.head, base.head);
		assert.equal(await realpath(destination), destination);
		const location = await rpc(editor, (api, ctx) => api.verify({ ...source, checkout: created }, ctx));
		assert.deepEqual(location, { machine: source.machine, folder: destination });

		const name = "Feature session";
		const childCount = (await store.children(project, context)).length;
		await run(editor, async (ctx) => {
			const { makeWorkspace } = await ctx.get(Workspace, { workspace: project });
			assert.ok(makeWorkspace);
			await run(admin, async (call) =>
				(await call.get(Workspace, { workspace: project })).setRole!(
					{ party: { kind: "person", person: editor.person }, role: "viewer" },
					call,
				),
			);
			await assert.rejects(
				makeWorkspace(
					{ kind: SessionWorkspace.name, name, input: { location: { kind: "folder", location } } },
					ctx,
				),
			);
		});
		assert.equal((await store.children(project, context)).length, childCount);
		await assert.rejects(list(editor));
		await assert.rejects(verify(editor));
		await refused(options(editor));
		await refused(review(editor));
		await refused(
			create(editor, {
				...creation,
				branch: "feature/revoked",
				destination: join(destinationRoot, "feature-revoked"),
			}),
		);

		// A failed session make leaves the checkout available. Refresh and retry only the session.
		const saved = (await list(admin)).checkouts.find(({ folder }) => folder === destination);
		assert.ok(saved);
		assert.deepEqual(saved, created);
		const recovered = await rpc(admin, (api, ctx) => api.verify({ ...source, checkout: saved }, ctx));
		const feature = await make(project, SessionWorkspace.name, name, {
			location: { kind: "folder", location: recovered },
		});
		assert.deepEqual(await locationOf(feature), location);
		assert.equal((await store.workspace(feature, context))?.parent, project);
		await assert.rejects(create(admin));
		assert.deepEqual(await locationOf(existing), original);
		assert.deepEqual(await defaults(), before);

		// The submitted list is a confirmation, never authority to wake or archive any of these sessions.
		const selection = { ...source, checkout: saved };
		const report = await rpc(admin, (api, ctx) => api.review(selection, ctx));
		assert.deepEqual(
			report.sessions.map((row) => row.workspace),
			[feature],
		);
		const removal = { ...selection, sessions: report.sessions, archive: true };
		const remove = (principal: PiRoamPrincipal, input = removal) =>
			rpc(principal, (api, ctx) => api.remove(input, ctx));
		await refused(remove(viewer));
		await refused(remove(editor));
		await refused(remove(admin, { ...removal, sessions: [] }), "invalid");
		await refused(
			remove(admin, { ...removal, sessions: report.sessions.map((row) => ({ ...row, workspace: existing })) }),
			"invalid",
		);
		await refused(remove(admin, { ...removal, folder: otherFolder }), "invalid");
		await refused(remove(admin, { ...removal, checkout: { ...saved, head: "0".repeat(40) } }), "invalid");
		await refused(remove(admin, { ...removal, checkout, sessions: (await review(admin)).sessions }), "invalid");
		assert.equal(await readFile(ignored, "utf8"), "keep");
		assert.deepEqual(await server.workers(context), {});
		assert.equal(await realpath(destination), destination);
		assert.deepEqual(await remove(admin), { notArchived: 0 });
		await assert.rejects(realpath(destination), { code: "ENOENT" });
		git(folder, "show-ref", "--verify", "refs/heads/feature/search");
		await refused(remove(admin), "invalid");
		const remaining = await list(admin);
		assert.ok(!remaining.checkouts.some((row) => row.folder === destination));
		assert.ok(!remaining.sessions.some((row) => row.workspace === feature));
		assert.ok(remaining.sessions.some((row) => row.workspace === existing));
		assert.ok(remaining.sessions.some((row) => row.workspace === session));
		await run(admin, async (ctx) =>
			(await ctx.get(Workspace, { workspace: project })).archiveWorkspace!(
				{ workspace: feature, archived: false },
				ctx,
			),
		);
		assert.deepEqual(await locationOf(feature), location);
		assert.ok((await list(admin)).sessions.some((row) => row.workspace === feature && row.issue === "missing"));
		assert.deepEqual(await defaults(), before);
		await run(admin, async (ctx) =>
			(await ctx.get(Workspace, { workspace: store.pi })).archiveWorkspace!(
				{ workspace: project, archived: true },
				ctx,
			),
		);
		await assert.rejects(list(admin));
		await assert.rejects(verify(admin));
	} finally {
		await server.close(context);
	}
});
